import { scanSecrets, type Conversion, type ConversionReport } from '@qe-bridge/conversion-core';
import {describeFindings,type DetailedFinding} from './security-findings.js';
import {configReader} from './static-config.js';
import {locate} from './parameterize.js';
import { playwrightConfig } from './package-template.js';
import { revisionOf, receipt } from './provenance.js';
import { bound } from './archive.js';
import { modeOptions, RequestError, type ModeOptions } from './contracts.js';
import { contract, link, linkedConversion, adapt, stepsOf, type Helper, type Mapping } from './link.js';
import { checkOutputs, framework, layout, type Profile, type Settings, type Output, type Status } from './profiles.js';
import { project, type ProjectFile } from './project.js';
import type { ProjectRequest } from './project-policy.js';
import { processFile, checkExpansion, type Services, type ConvertResponse } from './service.js';

export type ConversionRequest = ModeOptions & {
  project: ProjectRequest; revision: string; profile?: Profile; settings?: Partial<Settings>;
};
type Details = Pick<Conversion, 'scenarios' | 'steps' | 'assertions' | 'warnings'>;
export interface FileResult {
  migrationState?: ProjectFile['migrationState']|Status;
  source: string; status: Status; reason?: string; output?: string;
  mappings?: Details; validation?: ConversionReport;
  origins?: ConvertResponse['report']['origins']; ai?: ConvertResponse['report']['ai'];
  deterministic?: ConvertResponse['deterministic']; modeWarnings?: string[];
}

function options(input: unknown) {
  if (!input || typeof input !== 'object' || !('project' in input) || !('revision' in input)
    || typeof input.revision !== 'string' || Object.keys(input).some(k => ![
      'project','revision','profile','settings','mode','aiOptIn','dataClassification',
    ].includes(k))) throw new RequestError('INVALID_SCHEMA');
  const body = input as Record<string,unknown>;
  const mode = modeOptions(body);
  const plan = layout(body.profile, body.settings);
  const inventory = project(input.project, true);
  if (inventory.revision !== input.revision) throw new RequestError('STALE_PROJECT');
  return { plan, mode, inventory };
}

function copyData(f: ProjectFile, path: string): Output {
  return { path, sources: [f.path], origin: 'COPIED_APPROVED_DATA', kind: 'DATA',
    content: f.source!, dependencies: [], status: 'CONVERTED' };
}

export async function convertProject(input: unknown, services: Services, reconstruct = false) {
  const { inventory, plan, mode } = options(input);
  const { settings, profile } = plan;
  const { graph, facts, configurationInputs } = inventory.dependencies!;
  const sources = new Map(inventory.files.map(f => [f.id,f]));
  const features = inventory.files.filter(f => f.classification === 'FEATURE' ||
    (f.status === 'SECURITY_BLOCKED' && /\.feature$/i.test(f.path)));
  bound(features.length, 32);
  const readers=new Map<string,{path:string;fields:string[];destinations:Map<string,string>}>();
  const gatedHelpers=new Set<string>();
  const output = framework(plan);
  const infrastructure = [...output];
  const data = new Map<string,string>(), helpers = new Map<string,Helper>();
  const results: FileResult[] = [];
  const outputFindings:DetailedFinding[]=[];
  function recordUnsafe(path:string,findings:ConversionReport['securityFindings']){
    if(outputFindings.length<100) outputFindings.push(...describeFindings(path,findings,100-outputFindings.length));
  }
  const taggedHelpers: { source: string; output: string; mappings: Details }[] = [];
  const mapping = new Map<string,Mapping>(graph.edges.map(e => [e.id, {
    id: e.id, stepId: e.stepId, operation: e.operation, type: e.type, resolution: e.status, source: e.sourcePath, target: e.targetPath, line: e.line, status: 'UNRESOLVED',
    reason: e.status !== 'RESOLVED' ? e.reason : e.operation === 'CALL_SINGLE' ? 'Global callSingle lifetime requires review'
      : e.operation === 'CALL_ONCE' ? 'Unsupported callonce lifecycle' : 'Unsupported dependency behavior or blocked caller',
  }]));
  const configs = facts.filter(f => sources.get(f.path)?.classification === 'CONFIGURATION');
  const remediations=inventory.files.flatMap(f=>f.remediations??[]);
  bound(remediations.length,512);
  const selected=inventory.choices.filter(c=>c.selected);
  const variables=[...remediations,...selected].map(r=>r.variable);
  variables.push(...new Set(configurationInputs.map(c=>c.variable)));
  if(new Set(variables).size!==variables.length) throw new RequestError('OUTPUT_COLLISION');
  const environments = new Set(['QE_BASE_URL','QE_NON_PRODUCTION',...variables]);
  const shared=remediations.filter(r=>r.binding);
  const configSafe=configs.filter(c=>/karate-config.*\.js$/i.test(c.path)).length===1 &&
    new Set(shared.map(r=>r.binding)).size===shared.length;
  const bindings=(f:ProjectFile)=>new Map([...configurationInputs,...selected.filter(c=>c.path===f.path).map(c=>({...c,binding:c.name})),...(f.remediations??[]),...(configSafe?shared:[])].map(r=>[r.binding??r.variable,r.variable]));
  const environmentMappings = configs.flatMap(c => c.environment.map(name => ({
    source: c.path, name, variable: /(?:^|\.)BASE_URL$/.test(name) ? 'QE_BASE_URL' : variables.find(v=>name==='process.env.'+v || name===v),
  })));
  for(const c of selected) environmentMappings.push({source:c.path,name:c.name,variable:c.variable});
  const globalSetup = inventory.files.some(f => /(?:^|\/)karate-config(?:-[\w.-]+)?\.js$/i.test(f.path)
    && (f.status === 'SECURITY_BLOCKED' || graph.edges.some(e => e.sourceId === f.path
      && (e.authentication || e.operation === 'CALL_SINGLE'))));
  const destinations: { source: string; line: number; variable: string }[] = [];
  const issues: { source: string; reason: string }[] = [];
  const skipped = new Map(graph.blocked.map(b => [b.id, b.reasons.join(', ')]));
  for (const f of inventory.files) {
    if (f.status === 'SECURITY_BLOCKED' || f.status === 'UNSUPPORTED' || f.classification === 'HELPER'
      || f.classification === 'RUNNER' || f.classification === 'CONFIGURATION' && !configs.some(c => c.path === f.path)) {
      issues.push({ source: f.id, reason: f.warning ?? 'Manual source implementation required' });
    }
    if (f.classification === 'TEST_DATA' && skipped.has(f.id)) issues.push({ source: f.id, reason: 'Invalid or unsupported data' });
  }
  for (const c of configs) {
    if (c.dynamic || c.warnings.length || c.bindings.some(b => b.manual) || /\.js$/i.test(c.path)) {
      issues.push({ source: c.path, reason: 'Review configuration and environment mappings' });
    }
  }
  for (const file of features) {
    const reason = skipped.get(file.id) ?? (file.status === 'SECURITY_BLOCKED' ? 'Security blocked' : undefined);
    if (reason) results.push({ source: file.id, status: file.status === 'PARSE_FAILED' ? 'FAILED' : 'BLOCKED', reason });
  }
  let stepBudget = 0, aiBudget = 8;
  for (const id of graph.migrationOrder) {
    const file = sources.get(id)!;
    if(file.classification==='HELPER' && /\.js$/i.test(id) &&
       graph.edges.some(e=>e.targetId===id && e.operation==='CALL' && e.status==='RESOLVED')){
      const reader=configReader(file);
      if(!reader) continue;
      const path=settings.helperDir+'/'+plan.name(id)+'.config.ts';
      const unsafe=scanSecrets(reader.content,'OUTPUT');
      if(unsafe.length){recordUnsafe(path,unsafe);continue;}
      for(const variable of reader.destinations.values()) environments.add(variable);
      readers.set(id,{path,fields:reader.fields,destinations:reader.destinations});
      gatedHelpers.add(path);
      output.push({path,kind:'HELPER',sources:[id],origin:'DETERMINISTIC',status:'PARTIALLY_CONVERTED',
        content:reader.content,dependencies:['.env.example']});
      const issue=issues.find(i=>i.source===id);
      if(issue) issue.reason='Review static configuration, session lifetime and required environment names';
      continue;
    }
    if (file.classification === 'TEST_DATA') {
      if (/#(?:#)?\(|<!DOCTYPE|<!ENTITY/i.test(file.source!.replace(/#\((TEST_\w+)\)/g,(s,key)=>file.remediations?.some(r=>r.variable===key)?'':s))) {
        issues.push({ source: id, reason: 'Dynamic or unsafe test data' });
        continue;
      }
      const path = settings.dataDir + '/' + id;
      output.push(copyData(file, path));
      if (/\.json$/i.test(id)) {
        const reviver=file.remediations?.length ? ', (_key, value) => { ' + file.remediations.map(({variable:v})=>
          'if (value === "#('+v+')") { const item = process.env.'+v+'; if (!item) throw new Error("Missing required configuration '+v+'"); return item; }').join(' ')+' return value; }' : '';
        const reader = settings.helperDir + '/data/' + id + '.reader.ts';
        output.push({ path: reader, kind: 'HELPER', sources: [id], origin: 'DETERMINISTIC', status: 'CONVERTED',
          content: 'import { readFileSync } from "node:fs";\nexport function load(): unknown {\n  return JSON.parse(readFileSync('
            + JSON.stringify(path) + ', "utf8")'+reviver+');\n}\n', dependencies: [path] });
        data.set(id, reader);
      }
      continue;
    }
    if (file.classification !== 'FEATURE') continue;
    const edges = graph.edges.filter(e => e.sourceId === id);
    const incoming = graph.edges.filter(e => e.targetId === id && e.status === 'RESOLVED');
    const fail = (reason: string, status: Status = 'BLOCKED') => {
      results.push({ source: id, status, reason });
      for (const e of edges) delete mapping.get(e.id)!.generated;
    };
    if (!file.feature || !file.source || !file.feature.scenarios.length) {
      fail('No executable scenarios', 'UNSUPPORTED');
      continue;
    }
    try {
      checkExpansion(file.feature);
      bound(Buffer.byteLength(file.source), 65536);
      const weight = file.feature.scenarios.reduce((n, s) => n + (s.steps.length + (file.feature!.background?.steps.length ?? 0))
        * Math.max(1, s.examples.reduce((a,b) => a + Math.max(1,b.rows.length), 0)), 0);
      bound(stepBudget + weight, 2000);
      stepBudget += weight;
    } catch {
      fail('Conversion workload limit');
      continue;
    }
    if (globalSetup) {
      fail('Global authentication or initialization requires manual lifecycle mapping');
      continue;
    }
    if (file.feature.scenarios.length > 1 && !edges.length) {
      for (const scenario of file.feature.scenarios) {
        const calls = incoming.filter(e => e.targetScenarioId === scenario.scenarioId);
        if (!calls.length || taggedHelpers.length >= 32) continue;
        const slice = { ...file, feature: { ...file.feature, scenarios: [scenario] } };
        const target = contract(slice, calls, sources, plan);
        if (!target) continue;
        target.path = target.path.slice(0, -3) + '.L' + scenario.line + '.ts';
        const tagged = link(slice, target.path, [], plan, helpers, data, mapping, target);
        if (!tagged || tagged.environment.length || selected.some(c=>c.path===file.path)) continue;
        tagged.plan.parameters=bindings(file);
        const { conversion, validation } = linkedConversion(slice, tagged);
        if (!conversion.complete || validation.securityFindings.length || validation.unresolvedItems.length
          || validation.duplicates.definite.length || validation.duplicates.potential.length || !validation.typescript.syntaxValid) continue;
        const content = adapt(conversion, target.path, tagged, plan, infrastructure, false, target);
        if (scanSecrets(content, 'OUTPUT').length) continue;
        helpers.set(scenario.scenarioId, target);
        if(configurationInputs.some(c=>content.includes('process.env.'+c.variable))) gatedHelpers.add(target.path);
        output.push({ path: target.path, content, sources: [id], dependencies: [...tagged.dependencies],
          kind: calls.some(e => e.authentication) ? 'FIXTURE' : 'HELPER', origin: 'DETERMINISTIC', status: 'CONVERTED' });
        const { scenarios, steps, assertions, warnings } = conversion;
        taggedHelpers.push({ source: id, output: target.path, mappings: { scenarios, steps, assertions, warnings } });
      }
    }
    const helper = incoming.length ? contract(file, incoming, sources, plan) : undefined;
    const path = helper?.path ?? settings.testDir + '/' + plan.name(id) + '.spec.ts';
    const links = link(file, path, edges, plan, helpers, data, mapping, helper,readers);
    if (!links) {
      const js=edges.find(e=>e.targetPath?.endsWith('.js'));
      fail(js ? 'L'+js.line+' · '+js.targetPath+' requires an assigned call read of a static string configuration. Review dynamic logic or use a data-only helper.' : 'Unmapped dependency or unsupported call scope');
      continue;
    }
    for (const [line, variable] of links.plan.destinations) {
      destinations.push({ source: id, line, variable });
      environments.add(variable);
    }
    links.plan.parameters=bindings(file);
    const linked = !!configurationInputs.length || !!selected.length || !!remediations.length || !!helper || !!edges.length || !!links.environment.length;
    try {
      let details: Details, code: string, validation: ConversionReport;
      let standalone: ConvertResponse | undefined;
      if (linked || reconstruct) {
        const result = linkedConversion(file, links);
        details = result.conversion;
        code = result.conversion.code;
        validation = result.validation;
      } else {
        const checks = stepsOf(file).filter(s => s.command === 'match').length;
        const assist = mode.mode === 'ai-assisted' && !incoming.length && !file.feature.scenarios.some(s => s.examples.length)
          && checks <= aiBudget && !file.feature.background?.steps.some(s => s.command === 'match');
        if (assist) aiBudget -= checks;
        const result = await processFile('convert', { filename: id, source: file.source }, assist ? mode : {}, services);
        if (result.operation !== 'convert') throw new Error();
        standalone = result;
        details = result;
        code = result.generatedCode;
        validation = result.report;
      }
      if (validation.securityFindings.some(s => s.origin !== 'PROVIDER')) {
        recordUnsafe(path,validation.securityFindings.filter(f=>f.origin!=='PROVIDER'));
        fail('Security review required');
        continue;
      }
      const { scenarios, steps, assertions, warnings } = details;
      const assisted = !!standalone?.report.ai.accepted.length;
      const needsDestination=!!links.environment.length;
      const incomplete = !!warnings.length || !!validation.unresolvedItems.length || assisted
        || validation.status === 'INVALID' || !!validation.duplicates.potential.length || !!validation.duplicates.definite.length;
      const needsMappingReview=configurationInputs.some(c=>code.includes('process.env.'+c.variable)) || selected.some(c=>c.path===file.path) || [...links.dependencies].some(p=>gatedHelpers.has(p));
      const partial=incomplete || needsDestination || needsMappingReview;
      // Only the explicit shared base URL contract is supported in request helpers.
      if (helper && (incomplete || links.environment.some(v=>v!=='QE_BASE_URL'))) {
        const first=steps.find(s=>s.status!=='CONVERTED');
        fail(first ? 'Helper L'+first.line+' · '+(first.reason??'Review '+first.command) :
          'Helper needs manual mapping or environment configuration', 'UNSUPPORTED');
        continue;
      }
      const gate = needsDestination || needsMappingReview || !!incoming.length && !helper || validation.status === 'INVALID'
        || !!validation.duplicates.definite.length || !!validation.duplicates.potential.length;
      const status = partial || gate ? 'PARTIALLY_CONVERTED' : 'CONVERTED';
      const content = adapt({ code }, path, links, plan, infrastructure, gate, helper);
      const unsafe=scanSecrets(content,'OUTPUT');
      if (unsafe.length) {
        recordUnsafe(path,unsafe);
        fail('Generated content blocked');
        continue;
      }
      if (helper) {
        helpers.set(id, helper);
        if(needsDestination || needsMappingReview) gatedHelpers.add(path);
      }
      for (const e of edges) {
        const item = mapping.get(e.id)!;
        const occurrences = steps.filter(s => s.stepId === e.stepId);
        if(item.iteration) occurrences.push(...steps.filter(s=>s.stepId===item.iteration?.mapStepId));
        if (occurrences.length && occurrences.every(s => s.status === 'CONVERTED')) {
          item.status = 'MAPPED';
          delete item.reason;
        }
      }
      output.push({ path, content, kind: helper ? (path.startsWith(settings.fixtureDir + '/') ? 'FIXTURE' : 'HELPER') : 'TEST',
        sources: [id], origin: assisted ? 'MIXED' : status !== 'CONVERTED' ? 'MANUAL_REVIEW_REQUIRED' : 'DETERMINISTIC',
        status, dependencies: [...links.dependencies] });
      results.push({ source: id, output: path, status, mappings: { scenarios, steps, assertions, warnings }, validation,
        origins: standalone?.report.origins ?? steps.map(s => ({ stepId: s.stepId, executionId: s.executionId,
          generatedLines: s.generatedLines, assistedLines: [], origin: s.status === 'CONVERTED' ? 'DETERMINISTIC' : 'UNRESOLVED' })),
        ai: standalone?.report.ai, deterministic: standalone?.deterministic,
        modeWarnings: mode.aiOptIn && !standalone?.aiOptIn ? ['AI_SCOPE_RESTRICTED'] : standalone?.modeWarnings ?? [], reason: needsDestination || needsMappingReview ? 'Review configuration mappings including called helpers'
          : assisted ? 'AI-assisted review required' : gate ? 'Review call scope or validation findings'
          : partial ? 'Incomplete conversion' : undefined });
    } catch(error) {
      if(error instanceof RequestError && error.details.securityFindings){
        recordUnsafe(path,error.details.securityFindings);
        fail('Generated content blocked');
      } else fail('File conversion or validation failed', 'FAILED');
    }
  }
  const configSources = configs.map(c => c.path);
  const configuration = { destinations, environmentMappings, variables: [...environments], sources: configs, manual: issues.filter(i => configSources.includes(i.source)) };
  output.push({ path: 'playwright.config.ts', kind: 'CONFIGURATION', sources: configSources, dependencies: ['.env.example'],
    content: playwrightConfig(settings.testDir,configuration.variables.filter(n=>n!=='QE_NON_PRODUCTION' && !variables.includes(n))),
    origin: 'MANUAL_REVIEW_REQUIRED', status: 'PARTIALLY_CONVERTED' },
  { path: '.env.example', content: [...environments].map(n => n + '=').join('\n') + '\n', sources: configSources,
    dependencies: [], kind: 'CONFIGURATION', origin: 'DETERMINISTIC', status: 'CONVERTED' });
  locate(remediations,output);
  for(const item of remediations) if(!item.generated.length)
    issues.push({source:item.source,reason:'Check unmapped parameter '+item.variable});
  const preliminary = checkOutputs(output);
  if (!preliminary.syntaxAndLinksValid) {
    for (const f of output.filter(f => f.kind === 'TEST')) {
      f.content = f.content.replace(/^ {2}test\(/gm, '  test.skip(');
      f.status = 'PARTIALLY_CONVERTED';
      const r = results.find(item => item.output === f.path);
      if (r) { r.status = f.status; r.reason = 'Preliminary checks failed'; }
    }
  }
  for (const result of results) {
    const state=sources.get(result.source)?.migrationState;
    result.migrationState=state==='QUARANTINED'||state==='DEPENDENCY_BLOCKED'||state==='PARSE_FAILED'?state:result.status;
  }
  const dependencies = [...mapping.values()];
  const unresolved = dependencies.filter(m => m.status !== 'MAPPED');
  const count = (s: Status) => results.filter(f => f.status === s).length;
  const generated = (kind: Output['kind']) => output.filter(f => f.kind === kind).length;
  const summary = {
    features: features.length, converted: count('CONVERTED'), partial: count('PARTIALLY_CONVERTED'), blocked: count('BLOCKED'),
    unsupported: count('UNSUPPORTED'), failed: count('FAILED'), tests: generated('TEST'), helpers: generated('HELPER'),
    clients: generated('CLIENT'), fixtures: generated('FIXTURE'), configuration: generated('CONFIGURATION'),
    data: generated('DATA'), unresolvedDependencies: unresolved.length,
    deterministicSteps: results.reduce((n, r) => n + (r.origins?.filter(o => o.origin === 'DETERMINISTIC').length ?? 0),0),
    aiAccepted: results.reduce((n,r) => n + (r.ai?.accepted.length ?? 0),0),
    aiRejected: results.reduce((n,r) => n + (r.ai?.rejected.length ?? 0),0),
  };
  const assertionOrigins = results.flatMap(r => r.mappings?.assertions.map(a => {
    const origin = r.origins?.find(o => o.stepId === a.stepId && o.executionId === a.executionId);
    return { assertionId: a.assertionId, executionId: a.executionId, origin: origin?.origin, assistedLines: origin?.assistedLines };
  }) ?? []);
  const unresolvedItems = results.flatMap(r => r.validation?.unresolvedItems ?? []);
  const blockedSteps = results.filter(r => !r.mappings).flatMap(r => stepsOf(sources.get(r.source)!).map(step => ({
    stepId: step.stepId, source: r.source, line: step.line, status: r.status, reason: r.reason,
  })));
  const status: Status = !results.some(r => r.output) ? 'BLOCKED'
    : !inventory.summary.blocked && !inventory.dependencies!.securityFindings.length && summary.converted === summary.features && !issues.length && !unresolved.length && preliminary.syntaxAndLinksValid
      ? 'CONVERTED' : 'PARTIALLY_CONVERTED';
  const identity = { projectId: inventory.projectId, revision: inventory.revision, profile, settings };
  const generatedRevision = revisionOf(inventory.revision, profile, settings, output);
  const candidate = { generatedRevision, provenance: receipt(identity, output, results), status, unresolvedItems, blockedSteps, assertionOrigins, taggedHelpers, projectId: inventory.projectId, revision: inventory.revision, profile, settings, mode: mode.mode,
    files: output, results, summary, remediations, configuration, dependencies, unresolved, issues, preliminary,
    outputFindings, securityFindings: [...outputFindings,...inventory.dependencies!.securityFindings, ...inventory.files.flatMap(f => f.securityFindings.map(finding => ({ ...finding, source: f.path })))],
    reviewRequired: true, runnableVerified: false };
  bound(Buffer.byteLength(JSON.stringify(candidate)), 16 * 1024 * 1024);
  return candidate;
}
export type Candidate = Awaited<ReturnType<typeof convertProject>>;
export type CandidateResponse = { ok: true; requestId: string; candidate: Candidate };
