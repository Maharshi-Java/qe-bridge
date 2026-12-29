import { createHash } from 'node:crypto';
import ts from 'typescript';
import { bound } from './archive.js';
import { RequestError } from './contracts.js';
import { packageZip } from './package-zip.js';
import { guide, ignore, packageDefinition, tsconfig } from './package-template.js';
import { exportReview, type Binding } from './review.js';
import { hash } from './review-items.js';
import { validateProject, type ValidationRequest } from './validate-project.js';
import type { Candidate } from './convert-project.js';
import type { GeneratedInput } from './revision.js';
import { tree } from './project-parity.js';

export type ExportMode='review'|'review-completed';
export type ExportRequest={input:ValidationRequest;validationId:string;review?:Binding;mode:ExportMode;
  previewId?:string;acknowledged?:boolean};
function fingerprint({path,content}:GeneratedInput) {
  return {path,size:Buffer.byteLength(content),sha256:createHash('sha256').update(content).digest('hex')};
}
const json=(value:unknown)=>JSON.stringify(value,null,2)+'\n';
const security=(stage:'EXPORT'|'PACKAGE_INTEGRITY'='EXPORT',path?:string)=>new RequestError('SECURITY_REVIEW',{stage,path,securityFindings:[
  {category:'CONFIGURED',origin:'OUTPUT',line:0,redacted:'[REDACTED]'},
]});
const stale=()=>new RequestError('STALE_PROJECT');

// Keep edited code within the original renderer's vocabulary. A review ZIP
// may document omitted checks, never introduce arbitrary executable modules.
function equivalent(path:string,text:string,original:string,review:boolean) {
  if (text===original) return true;
  if (!path.endsWith('.ts') || path==='playwright.config.ts') return false;
  const printer=ts.createPrinter({removeComments:true});
  const expected=printer.printFile(tree(original)).split('\n');
  const actual=printer.printFile(tree(text)).split('\n');
  let index=0;
  for (const line of expected) {
    if (line===actual[index]) index++;
    else if (!review || !line.trimStart().startsWith('expect(')) return false;
  }
  return index===actual.length;
}

export async function prepareExport(body:unknown,download=false) {
  const request=body as ExportRequest;
  if (!request || typeof request!=='object' || !['review','review-completed'].includes(request.mode) ||
    typeof request.validationId!=='string' || Object.keys(request).some(k=>!['input','review','validationId','mode',
      ...download?['previewId','acknowledged']:[]].includes(k))) throw new RequestError('INVALID_SCHEMA');
  const {input,mode}=request;
  if (download && (typeof request.previewId!=='string' || (mode==='review' && request.acknowledged!==true) ||
      (request.acknowledged!==undefined && typeof request.acknowledged!=='boolean'))) throw new RequestError('INVALID_SCHEMA');
  let candidate:Candidate|undefined;
  const v=await validateProject(input,c=>{candidate=c;});
  if (!candidate || request.validationId!==v.validationId) throw stale();
  const review=request.review!==undefined ? exportReview(request.review,input,v) : undefined;
  const completed=review?.status==='REVIEW_COMPLETED' && review.readiness==='READY_FOR_EXECUTION_REVIEW';
  const blockers:string[]=[];
  if (mode==='review-completed' && !completed) blockers.push('Current completed review and all technical gates required.');
  if (v.status==='SECURITY_REVIEW' || v.securityFindings.length || candidate.securityFindings.length) throw security();
  if (v.duplicates.some(d=>d.category==='FILE')) throw new RequestError('OUTPUT_COLLISION');
  const expected=new Map(candidate.files.map(f=>[f.path,f]));
  const files=[...input.files].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  const names=new Set(files.map(f=>f.path));
  if (!names.has('playwright.config.ts') || !names.has('.env.example')) throw new RequestError('INVALID_PROFILE');
  for (const f of files) {
    const base=expected.get(f.path);
    // A generated lookup has two arguments. Its comma is not a CSV field delimiter.
    // Preserve the original file for template comparison and the final ZIP scan.
    const dataText=f.path.endsWith('.ts') ? f.content.replace(
      /qeEnv\(process\.env\.([A-Z][A-Z0-9_]*), "\1"\)/g,'qeEnv()') : f.content;
    if (!base || /\/(?:package(?:-lock)?\.json|tsconfig(?:\.[^/]*)?\.json|npm-shrinkwrap\.json)$/i.test(f.path) ||
      /^(migration|test-results|playwright-report)(\/|$)/i.test(f.path) ||
      !equivalent(f.path,f.content,base.content,mode==='review') ||
      /(?:https?|ftp):\/\/(?![\w.-]+\.invalid(?:[/:]|["'\s]|$))/i.test(f.content) ||
      /(?:<!DOCTYPE|<!ENTITY)/i.test(f.content) ||
      /(?:password|authorization|api[-_]?key|private[-_]?key|access[-_]?token)\s*(?:>|,)\s*[^<\s,]/i.test(dataText))
      throw security('PACKAGE_INTEGRITY',f.path);
  }
  if (v.unresolvedItems.some(i=>i.category==='SKIP')) throw security('PACKAGE_INTEGRITY');
  if (ts.convertCompilerOptionsFromJson(tsconfig.compilerOptions,'/').errors.length ||
    Object.keys(packageDefinition.scripts).some(key=>!['typecheck','test','list','report'].includes(key)) ||
    Object.keys(packageDefinition.devDependencies).some(name=>!['@playwright/test','typescript','@types/node'].includes(name)))
    throw new RequestError('INVALID_PROFILE');
  const variables=candidate.configuration.variables;
  const missing=candidate.files.filter(f=>!names.has(f.path)).map(f=>f.path);
  if (mode==='review-completed' && (missing.length || !v.metrics.typescriptValid || v.unresolvedItems.length))
    blockers.push('Outstanding package integrity findings.');
  const reviewStatus=review?.status ?? 'NOT_REVIEWED';
  const reviewId=hash(review ?? [v.validationId,reviewStatus]);
  const metadata={mode,projectId:v.projectId,revision:v.revision,generatedRevision:v.generatedRevision,
    profile:v.profile,settings:v.settings,validationId:v.validationId,reviewId,reviewStatus,
    validationStatus:v.status,runtimeVerification:v.runtimeVerification,semanticVerification:v.semanticVerification};
  const warnings=['Runtime behavior is unverified. Only isolated, authorized non-production use is permitted.',
    ...(mode==='review'?['Incomplete review package. Resolve blockers and complete manual review before use.']:[]),
    ...missing.map(path=>'Missing generated file '+path)];
  const filename='qe-'+v.profile+'-'+mode+'-'+v.generatedRevision.slice(0,12)+'.zip';
  const reports:GeneratedInput[]=[];
  function evidence(name:string,data:object) {
    const content=json({...metadata,...data});
    bound(Buffer.byteLength(content),8*1024*1024);
    reports.push({path:'migration/'+name+'.json',content});
  }
  // Deliberately omit raw syntax, provider payloads, comments, reviewer text,
  // scenario titles, session handles and compiler message text.
  const findings=v.unresolvedItems.map(({id,category,source,sourceLine,path,line,stepId,executionId,status,reason})=>
    ({id,category,source,sourceLine,path,line,stepId,executionId,status,reason}));
  const table=v.steps.map(({source,sourceLine,path,stepId,executionId,scenarioId,assertionId,origin,context,status,generatedLines,edited})=>
    ({source,sourceLine,path,stepId,executionId,scenarioId,assertionId,origin,context,status,generatedLines,edited}));
  if(candidate.remediations.length) evidence('remediation-report',{items:v.remediations,variables});
  evidence('conversion-report',{status:review?.conversionStatus ?? candidate.status,
    files:v.fileResults.map(({source,path,status,origin,edited})=>({source,path,status,origin,edited})),
    deterministic:table.filter(s=>s.origin==='DETERMINISTIC').length,assisted:table.filter(s=>s.origin==='AI_ASSISTED').length,
    unresolved:table.filter(s=>s.origin==='UNRESOLVED').length,variables});
  evidence('static-parity-report',{metrics:v.metrics,typescript:{...v.typescript,
    diagnostics:v.typescript.diagnostics.map(({code,phase,path,line,column,source,sourceLine})=>({code,phase,path,line,column,source,sourceLine}))}});
  evidence('dependency-report',{missing,dependencies:v.dependencies.map(({id,source,sourceLine,target,generated,originalStatus,status,operation,circular})=>
    ({id,source,sourceLine,target,generated,originalStatus,status,operation,circular})),
    imports:candidate.files.map(f=>({path:f.path,requires:f.dependencies}))});
  evidence('review-report',{counts:review?.counts,completed:review?.completed,readiness:review?.readiness ?? 'NOT_READY',
    decisions:[...review?.items ?? [],...review?.history ?? []].map(({id,category,status,severity,fingerprint,decision,timestamp,validationId})=>
      ({id,category,status,severity,fingerprint,decision,timestamp,validationId})),
    skips:review?.skips.map(({kind,path,line,executionId})=>({kind,path,line,executionId}))});
  evidence('unresolved-items',{findings,warnings});
  evidence('source-mapping',{steps:table,scenarios:v.scenarios.map(({source,sourceLine,path,line,scenarioId,executionId,status,skipped})=>
    ({source,sourceLine,path,line,scenarioId,executionId,status,skipped}))});
  const readme=(candidate.remediations.length?'Required string parameters are listed in migration/remediation-report.json. Supply exact values via the authorized non-production process environment. Include the full header for authorization mappings. Never populate the template or commit values.\n\n':'')+guide(mode,v.profile,v.settings,variables,v.status,reviewStatus,findings.length)+[
    '', '## Migration summary','',
    '- Original feature files '+v.metrics.sourceFeatures,
    '- Generated test files '+v.metrics.generatedTests,
    '- Matched step occurrences '+v.metrics.steps.matched+' of '+v.metrics.steps.total,
    '- Matched assertions '+v.metrics.assertions.matched+' of '+v.metrics.assertions.total,
    '- Unresolved dependency mappings '+(v.metrics.dependencies.total-v.metrics.dependencies.matched),
    '- Required generated files missing '+missing.length,
    '- Pending review decisions '+(review?.counts.pending ?? 'Review not started'),
    '','These counts cover known static occurrences. Unknown runtime counts remain unverified.','',
  ].join('\n');
  files.push({path:'package.json',content:json(packageDefinition)},{path:'tsconfig.json',content:json(tsconfig)},
    {path:'.gitignore',content:ignore},{path:'README.md',content:readme},...reports);
  const inventory=files.map(fingerprint);
  const manifest={path:'migration/manifest.json',content:json({...metadata,algorithm:'SHA-256',excludes:'migration/manifest.json',files:inventory})};
  files.push(manifest);
  const zip=packageZip(files);
  const previewId=createHash('sha256').update(zip).digest('hex');
  if (download && request.previewId!==previewId) throw stale();
  if (download && blockers.length) throw new RequestError('EXPORT_BLOCKED');
  const preview={...metadata,eligible:!blockers.length,blockers,warnings,variables,filename,previewId,
    inventory:[...inventory,fingerprint(manifest)],fileCount:files.length,bytes:zip.length,
    findings,reports:[...reports,manifest]};
  return {preview,zip};
}
export type ExportPreview=Awaited<ReturnType<typeof prepareExport>>['preview'];
export type PreviewResponse={ok:true;requestId:string;preview:ExportPreview};
