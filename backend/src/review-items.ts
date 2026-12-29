import { createHash } from 'node:crypto';
import type { Candidate } from './convert-project.js';
import type { ProjectValidationReport } from './validate-project.js';
import type { Reference } from './project-parity.js';
import { bound } from './archive.js';

export type Decision = 'ACCEPTED'|'REJECTED'|'MANUAL_CORRECTION_REQUIRED'|'REMOVE_SKIP';
type ItemStatus = Exclude<Decision,'REMOVE_SKIP'>|'PENDING'|'BLOCKED'|'STALE'|'RESOLVED';
type ReviewStatus = 'NOT_REVIEWED'|'REVIEW_IN_PROGRESS'|'CHANGES_REQUIRED'|'REVIEW_COMPLETED_WITH_BLOCKERS'|'REVIEW_COMPLETED'|'STALE';
type Location = Omit<Reference,'origin'> & { origin?: string; assertionId?: string; generatedLines?: number[] };
export interface Item extends Location {
  id:string; fingerprint:string; category:string; reason:string; severity:'BLOCKER'|'REQUIRED'|'WARNING';
  status:ItemStatus; validationStatus:string; revision:string; generatedRevision:string; validationId:string;
  profile:Candidate['profile']; comment?:string; decisionReason?:string; timestamp?:string; decision?:Decision;
}
export const hash = (value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function generate(report:ProjectValidationReport, baseline:Candidate) {
  const {revision,generatedRevision,validationId,profile} = report;
  const items = new Map<string,Item>();
  function add(ref:Location, category:string, reason:string, validationStatus:string,
    severity:Item['severity']='REQUIRED', discriminator='') {
    const {source,sourceLine,path,line,scenario,scenarioId,executionId,stepId,assertionId,origin,context,generatedLines} = ref;
    const location = {source,sourceLine,path,line,scenario,scenarioId,executionId,stepId,assertionId,origin,context,generatedLines};
    const id = hash([revision,category,source,path,executionId,context,stepId,assertionId,sourceLine,stepId ? undefined : line,discriminator]);
    if (items.has(id)) return;
    bound(items.size+1,10000);
    items.set(id,{...location,id,revision,generatedRevision,validationId,profile,category,validationStatus,
      fingerprint:hash([validationId,id,location,reason,validationStatus]),reason,severity,
      status:severity==='BLOCKER' ? 'BLOCKED' : 'PENDING'});
  }
  const skips: {kind:'INTENTIONAL'|'MIGRATION';path:string;line?:number;executionId:string;reason:string;removable:boolean}[]=[];
  const files = new Map(baseline.files.map(f=>[f.path,f]));
  for (const row of report.scenarios) {
    const output = files.get(row.path ?? '');
    if (!output && row.source && row.executionId) {
      skips.push({path:row.source,executionId:row.executionId,kind:'MIGRATION',reason:'No output · '+row.reason,removable:false});
    }
    if (output?.kind!=='TEST') continue;
    const scenario = baseline.results.find(r=>r.output===row.path)?.mappings?.scenarios.find(s=>s.executionId===row.executionId);
    if (!scenario) continue;
    if (row.status==='MATCHED') add(row,'SCENARIO','Review request order, setup and deterministic mappings',row.status);
    const header = '  test.skip('+JSON.stringify(scenario.title)+',';
    const line = output.content.split('\n').findIndex(l=>l.startsWith(header))+1;
    if (!line) {
      if (row.skipped) skips.push({path:output.path,line:row.line,executionId:scenario.executionId,
        kind:'MIGRATION',reason:'Unexpected skip introduced during editing',removable:false});
      continue;
    }
    const intentional = scenario.tags.includes('@ignore');
    const assisted = report.steps.some(s=>s.executionId===row.executionId && s.origin==='AI_ASSISTED');
    const removable = !intentional && assisted && scenario.status==='CONVERTED' && !row.edited && row.status==='MATCHED';
    const reason = intentional ? 'Original @ignore must remain' : removable ? 'AI-assisted execution requires explicit release'
      : scenario.reason ?? 'Migration skip requires correction or lifecycle review';
    skips.push({path:output.path,line:row.line ?? line,executionId:scenario.executionId,kind:intentional?'INTENTIONAL':'MIGRATION',reason:row.skipped?reason:'Expected skip missing · '+reason,removable});
    if (!intentional) add({...row,line},'MIGRATION_SKIP',reason,row.status,removable?'REQUIRED':'BLOCKER');
  }
  for (const s of report.steps) {
    if (s.origin==='AI_ASSISTED') add(s,'AI_MAPPING','Check the assisted assertion against the original condition. Runtime behavior is unverified.',s.status);
    else if (s.assertionId && s.status==='MATCHED') add(s,'ASSERTION','Confirm assertion subject, expected result and request stage',s.status);
  }
  for (const f of report.fileResults) {
    if (f.edited) add(f,'MANUAL_EDIT','Inspect changes against the conversion baseline',f.status);
    if (['HELPER','CLIENT','FIXTURE'].includes(f.category) && f.status==='MATCHED')
      add(f,f.category,'Check arguments, return values, authentication and isolation',f.status);
  }
  for (const c of report.configuration) if(c.category==='PARAMETER'&&c.status==='MATCHED')
    add(c,'PARAMETER',c.reason,c.status,'REQUIRED',c.reason);
  for (const c of report.configuration) if (c.category!=='PARAMETER' && c.status==='MATCHED')
    add(c,'CONFIGURATION','Confirm environment names, destinations and placeholder usage',c.status);
  for (const d of report.dependencies) if (d.status==='MATCHED')
    add(d,d.type==='AUTHENTICATION_HELPER'?'AUTHENTICATION':'DEPENDENCY','Verify '+d.operation+' scope and shared behavior',d.status,'REQUIRED',d.id);
  for (const f of report.unresolvedItems) {
    if (f.category==='REQUEST' && report.unresolvedItems.some(o=>o.category==='STEP' && o.stepId===f.stepId && o.context===f.context)) continue;
    const category = f.status==='DEFINITE'||f.status==='POTENTIAL' ? 'DUPLICATE' : f.category;
    add(f,category,f.reason,f.status,f.status==='POTENTIAL'?'WARNING':'BLOCKER',
      category==='DEPENDENCY' || category==='TYPESCRIPT' || category==='DUPLICATE'
        ? f.reason+'#'+f.id.split(':').at(-1) : f.reason);
  }
  if (!report.metrics.scenarios.total || report.metrics.unknownOccurrences)
    add({},'COVERAGE','No complete execution inventory','UNKNOWN','BLOCKER');
  return {items:[...items.values()],skips};
}

export interface State extends ReturnType<typeof generate> {
  session:string; version:number; validation:ProjectValidationReport; history:Item[];
  conversionStatus:Candidate['status']; completed?:string; expires:number;
}
export function summary(state:State) {
  const {validation:v,items,history,skips,completed,session,version,conversionStatus}=state;
  const blockers=items.filter(i=>i.severity==='BLOCKER');
  const pending=items.filter(i=>i.status==='PENDING');
  const rejected=items.filter(i=>i.status==='REJECTED'||i.status==='MANUAL_CORRECTION_REQUIRED');
  const technicallyBlocked = blockers.length>0 || v.securityFindings.length>0 || !v.typescript.syntaxValid ||
    !v.typescript.typeChecked || !v.typescript.typeValid || !['STRUCTURALLY_VALID','REVIEW_REQUIRED'].includes(v.status)
    || [v.metrics.assertions,v.metrics.steps,v.metrics.scenarios,v.metrics.dependencies,v.metrics.configuration,v.metrics.requests]
      .some(m=>m.matched!==m.total) || v.metrics.unknownOccurrences;
  const required = pending.filter(i=>i.severity==='REQUIRED');
  const canRelease = !technicallyBlocked && !rejected.length && required.every(i=>i.category==='MIGRATION_SKIP');
  const outstanding=technicallyBlocked || !!required.length || !!rejected.length;
  const status:ReviewStatus = completed ? outstanding?'REVIEW_COMPLETED_WITH_BLOCKERS':'REVIEW_COMPLETED'
    : rejected.length || technicallyBlocked ? 'CHANGES_REQUIRED' : items.some(i=>i.decision)?'REVIEW_IN_PROGRESS':'NOT_REVIEWED';
  const count=(s:ItemStatus)=>items.filter(i=>i.status===s).length;
  return {session,version,projectId:v.projectId,revision:v.revision,generatedRevision:v.generatedRevision,profile:v.profile,
    settings:v.settings,validationId:v.validationId,validationStatus:v.status,metrics:v.metrics,conversionStatus,
    status,completed,canRelease,canComplete:!completed && !required.some(i=>i.category!=='MIGRATION_SKIP') &&
      !(canRelease && required.length),readiness:status==='REVIEW_COMPLETED'?'READY_FOR_EXECUTION_REVIEW':'NOT_READY',
    runtimeVerification:v.runtimeVerification,semanticVerification:v.semanticVerification,skips,items,history,
    counts:{total:items.length,pending:pending.length,accepted:count('ACCEPTED'),blocked:blockers.length,
      rejected:count('REJECTED')+history.filter(i=>i.decision==='REJECTED').length,corrections:count('MANUAL_CORRECTION_REQUIRED'),
      resolved:history.filter(i=>i.status==='RESOLVED').length,stale:history.filter(i=>i.status==='STALE').length},
    manualFiles:v.fileResults.filter(f=>f.edited).map(f=>f.path),findings:v.unresolvedItems,
    notice:'Local review evidence only. No authenticated identity, execution authorization or semantic guarantee.'};
}
export type ReviewReport = ReturnType<typeof summary>;

