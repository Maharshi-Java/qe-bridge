import { describeFindings, type DetailedFinding } from './security-findings.js';
import { createHash,randomUUID } from 'node:crypto';
import { scanSecrets, shape } from '@qe-bridge/conversion-core';
import { bound } from './archive.js';
import { RequestError } from './contracts.js';
import { convertProject, type ConversionRequest } from './convert-project.js';
import { layout } from './profiles.js';
import { project, safePath } from './project.js';
import { excluded } from './project-policy.js';
import { compile, screen } from './project-compiler.js';
import { parity, tree, type Finding, type Match } from './project-parity.js';
import { restore, revisionOf } from './provenance.js';
import type { GeneratedInput } from './revision.js';

export type ValidationRequest = Pick<ConversionRequest,'project'|'revision'|'profile'|'settings'> & {
  generatedRevision: string; files: GeneratedInput[]; provenance?: string;
};
// Evidence issued by another backend process must be revalidated.
const validationSession=randomUUID();
type Status = 'STRUCTURALLY_VALID'|'REVIEW_REQUIRED'|'INVALID'|'INCOMPLETE'|'SECURITY_REVIEW';
function metric(rows: {status:string}[], unknown = false) {
  const count = (s: Match) => rows.filter(r => r.status === s).length;
  const matched = count('MATCHED');
  return { total:rows.length, matched, partial:count('PARTIALLY_CONVERTED'), missing:count('MISSING'),
    unsupported:count('UNSUPPORTED'), coverage:!rows.length || unknown ? null : matched / rows.length };
}
function parse(input: unknown) {
  const b = input as ValidationRequest;
  if (!b || typeof b !== 'object' || !Array.isArray(b.files) || typeof b.revision !== 'string'
    || typeof b.generatedRevision !== 'string' || Object.keys(b).some(k =>
      !['project','revision','generatedRevision','profile','settings','files','provenance'].includes(k)))
    throw new RequestError('INVALID_SCHEMA');
  bound(b.files.length,1100);
  let bytes = 0;
  for (const f of b.files) {
    if (!f || typeof f.path !== 'string' || typeof f.content !== 'string' || Object.keys(f).length !== 2)
      throw new RequestError('INVALID_SCHEMA');
    if (safePath(f.path,340) !== f.path || /\.d\.ts$/i.test(f.path) || (f.path !== '.env.example' && excluded(f.path)))
      throw new RequestError('UNSAFE_PATH');
    bound(Buffer.byteLength(f.content),524288);
    bound(bytes += Buffer.byteLength(f.content),4194304);
  }
  const { profile,settings } = layout(b.profile,b.settings);
  if (revisionOf(b.revision,profile,settings,b.files) !== b.generatedRevision) throw new RequestError('STALE_PROJECT');
  return { ...b, profile,settings };
}

export async function validateProject(input: unknown, capture?:(baseline:Awaited<ReturnType<typeof convertProject>>)=>void) {
  const { project: original,revision,generatedRevision,profile,settings,files,provenance } = parse(input);
  const baseline = await convertProject({project:original,revision,profile,settings},{environment:{}},true);
  restore(baseline,provenance);
  capture?.(baseline);
  const inventory = project(original,true);
  const validationId = createHash('sha256').update(JSON.stringify([validationSession,baseline.projectId,revision,generatedRevision,profile,provenance])).digest('hex');
  const findings: Finding[] = [], duplicates: Finding[] = [], configuration: Finding[] = [];
  const outputFindings:DetailedFinding[]=[...baseline.outputFindings];
  const securityFindings: Finding[] = inventory.files.filter(f=>f.status === 'SECURITY_BLOCKED').map(f=>({
    source:f.path,sourceLine:f.securityFindings[0]?.line,category:'SECURITY',status:'SECURITY_REVIEW',reason:'Original file quarantined'}));
  for(const finding of baseline.outputFindings){
    securityFindings.push({path:finding.filename,line:finding.line,category:'SECURITY',status:'SECURITY_REVIEW',reason:'Generated content quarantined'});
  }
  for (const edge of inventory.dependencies!.graph.edges) if (edge.status === 'SECURITY_BLOCKED')
    securityFindings.push({source:edge.sourcePath,sourceLine:edge.line,category:'SECURITY',status:'SECURITY_REVIEW',
      reason:'Dependency blocked by project security policy'});
  const expected = new Map(baseline.files.map(f => [f.path,f]));
  const submitted = new Map<string,string>(), changed = new Set<string>();
  const seen = new Map<string,string>(), folders = new Set<string>();
  for (const {path,content} of files) {
    const name = path.toUpperCase();
    const parts = name.split('/');
    parts.pop();
    while (parts.length) {
      if (seen.has(parts.join('/'))) throw new RequestError('OUTPUT_COLLISION');
      folders.add(parts.join('/'));
      parts.pop();
    }
    if (folders.has(name)) throw new RequestError('OUTPUT_COLLISION');
    const previous = seen.get(name);
    if (previous) {
      duplicates.push({path,category:'FILE',status:'DEFINITE',reason:'Duplicate output path'});
      submitted.delete(previous);
      continue;
    }
    seen.set(name,path);
    const secrets = scanSecrets(content,'OUTPUT');
    if (secrets.length && outputFindings.length<100) outputFindings.push(...describeFindings(path,secrets,100-outputFindings.length));
    if (secrets.length || !screen(path,content) || (path === '.env.example' && content.split(/\r?\n/).some(l => l && !/^[A-Z_]\w*=$/.test(l)))) {
      securityFindings.push({path,line:secrets[0]?.line,category:'SECURITY',status:'SECURITY_REVIEW',
        reason:'Quarantined sensitive content or unsafe compiler input'});
      continue;
    }
    submitted.set(path,content);
    if (!expected.has(path)) findings.push({path,category:'STRUCTURE',status:'UNEXPECTED',reason:'Unexpected file for profile'});
  }
  for (const f of baseline.files) {
    const actual = submitted.get(f.path);
    const missing = actual === undefined;
    const modified = !missing && actual !== f.content && (!f.path.endsWith('.ts') || shape(tree(f.content)) !== shape(tree(actual)));
    if (modified) changed.add(f.path);
    const row = {source:f.sources[0],path:f.path,category:f.kind,status:missing ? 'MISSING' : modified ? 'PARTIALLY_CONVERTED' : 'MATCHED',
      reason:missing ? 'Required file unavailable' : modified ? 'Generated structure changed' : 'Structure matched'};
    if (f.kind === 'CONFIGURATION') configuration.push(row);
    if (missing || modified) findings.push(row);
    for (const dep of f.dependencies) if (!submitted.has(dep)) findings.push({...row,category:'DEPENDENCY',status:'MISSING',reason:'Missing ' + dep});
  }
  const config = baseline.configuration;
  const remediations=baseline.remediations.map(r=>({...r}));
  for(const r of remediations) {
    const ok=submitted.get('.env.example')?.split('\n').includes(r.variable+'=') &&
      r.generated.length>0 && r.generated.every(g=>!changed.has(g.path)&&submitted.has(g.path));
    if(!ok) r.status='MANUAL_REVIEW_REQUIRED';
    const row={source:r.source,sourceLine:r.sourceLine,stepId:r.stepId,path:r.generated[0]?.path,line:r.generated[0]?.line,
      category:'PARAMETER',status:ok?'MATCHED':'MISSING',reason:'Check required configuration '+r.variable+' and '+r.relationship+
        (r.reviewReason==='CONFIRM_RELATIONSHIP'?'. Confirm whether separate bindings should share a value.':'')+
        (r.references?.length?' Source lines '+[...new Set(r.references.map(ref=>ref.line))].slice(0,12).join(', '):'')};
    configuration.push(row);
    if(!ok) findings.push(row);
  }
  for (const d of config.destinations) {
    const path = baseline.results.find(r => r.source === d.source)?.output;
    const valid = path && submitted.has(path) && !changed.has(path) && submitted.get('.env.example')?.split('\n').includes(d.variable + '=');
    const row = {source:d.source,sourceLine:d.line,path,category:'CONFIGURATION',status:valid ? 'MATCHED' : 'PARTIALLY_CONVERTED',
      reason:valid ? 'Placeholder reference preserved' : 'Check destination and environment declaration'};
    configuration.push(row);
    if (!valid) findings.push(row);
  }
  for (const env of config.environmentMappings) {
    const status = !env.variable ? 'UNSUPPORTED' : submitted.get('.env.example')?.split('\n').includes(env.variable + '=') ? 'MATCHED' : 'MISSING';
    const row = {source:env.source,path:'.env.example',status,category:'ENVIRONMENT',reason:status === 'MATCHED'
      ? 'Placeholder present. Runtime value unverified.' : 'Environment reference needs manual mapping'};
    configuration.push(row);
    if (status !== 'MATCHED') findings.push(row);
  }
  for (const issue of baseline.issues) {
    const isConfig = config.sources.some(c=>c.path===issue.source);
    const row = {source:issue.source,category:!isConfig ? 'SOURCE' :'CONFIGURATION',status:'UNSUPPORTED',reason:issue.reason};
    if (isConfig) configuration.push(row);
    findings.push(row);
  }
  const { scenarios,steps,assertions,dependencies,unknown } = parity(baseline,inventory,submitted,changed,findings,duplicates);
  const requests = steps.filter(s => ['url','path','header','headers','param','params','form field','configure','set','request','method'].includes(s.command ?? ''));
  for (const row of requests) if (row.status !== 'MATCHED' && row.command !== 'method')
    findings.push({...row,category:'REQUEST'});
  const typescript = compile(Array.from(submitted,([path,content]) => ({path,content})));
  for (const d of typescript.diagnostics) {
    const step = steps.find(s => s.path === d.path && s.generatedLines.includes(d.line));
    d.source = step?.source ?? expected.get(d.path)?.sources[0];
    d.sourceLine = step?.sourceLine;
    d.stepId = step?.stepId;
    findings.push({...d,category:'TYPESCRIPT',status:'INVALID',reason:'TS' + d.code + ' ' + d.message});
  }
  for (const r of baseline.results) if (!r.output) findings.push({source:r.source,category:'SOURCE',status:r.status,reason:r.reason ?? 'No generated output'});
  findings.push(...duplicates.filter(d => !findings.includes(d)),...securityFindings);
  const fileResults: (Omit<Finding,'origin'> & {origin?:string;edited?:boolean})[] = baseline.files.flatMap(f => (f.sources.length ? f.sources : [undefined]).map(source => {
    const edited = submitted.has(f.path) && submitted.get(f.path) !== f.content;
    const issue = findings.find(i => i.path === f.path && i.status === 'INVALID') ?? findings.find(i => i.path === f.path);
    return {source,path:f.path,category:f.kind,origin:f.origin,edited,
      status:!submitted.has(f.path) ? 'MISSING' : issue ? issue.status : edited ? 'REVIEW_REQUIRED' : 'MATCHED',
      reason:issue?.reason ?? (edited ? 'Manual edit' : 'Structure matched')};
  }));
  fileResults.push(...findings.filter(f => f.category === 'SOURCE' || f.category === 'STRUCTURE'));
  const metrics = {sourceFeatures:baseline.summary.features,generatedTests:[...submitted.keys()].filter(p=>p.endsWith('.spec.ts')).length,
    originalScenarios:inventory.summary.scenarios,expandedExecutions:inventory.summary.executions,
    typescriptValid:!typescript.diagnostics.length,scenarios:metric(scenarios,unknown),steps:metric(steps,unknown),
    assertions:metric(assertions,unknown),requests:metric(requests,unknown),dependencies:metric(dependencies),
    configuration:metric(configuration),definite:duplicates.filter(d=>d.status === 'DEFINITE').length,
    potential:duplicates.filter(d=>d.status === 'POTENTIAL').length, unknownOccurrences:unknown};
  const invalid = typescript.diagnostics.length || metrics.definite || findings.some(f => ['SKIP','STRUCTURE'].includes(f.category) || f.status === 'UNEXPECTED');
  const incomplete = !scenarios.length || unknown || findings.some(f => !['REVIEW_REQUIRED','POTENTIAL'].includes(f.status));
  const status: Status = securityFindings.length || inventory.summary.blocked ? 'SECURITY_REVIEW' : invalid ? 'INVALID' : incomplete ? 'INCOMPLETE'
    : remediations.length || provenance || baseline.files.some(f=>f.kind==='TEST' && f.status!=='CONVERTED') || findings.length || files.some(f => expected.get(f.path)?.content !== f.content) ? 'REVIEW_REQUIRED' : 'STRUCTURALLY_VALID';
  const report = {remediations,projectId:baseline.projectId,validationId,revision,generatedRevision,profile,settings,status,runtimeVerification:'NOT_PERFORMED' as const,
    humanReviewRequired:true,semanticVerification:'UNVERIFIED' as const, runtimeInvocationCounts:null,metrics,fileResults,scenarios,steps,assertions,requests,dependencies,configuration,typescript,
    duplicates,securityFindings,outputFindings,unresolvedItems:findings.map((f,i) => ({...f,id:validationId + ':' + i}))};
  bound(Buffer.byteLength(JSON.stringify(report)),16777216);
  return report;
}
export type ProjectValidationReport = Awaited<ReturnType<typeof validateProject>>;
export type ValidationResponse = {ok:true;requestId:string;report:ProjectValidationReport};

