import { randomUUID } from 'node:crypto';
import { scanSecrets } from '@qe-bridge/conversion-core';
import { RequestError } from './contracts.js';
import { bound } from './archive.js';
import type { Candidate } from './convert-project.js';
import { validateProject, type ProjectValidationReport, type ValidationRequest } from './validate-project.js';
import { changeMapping } from './review-mapping.js';
import { generate, hash, summary, type Decision, type State, type Item } from './review-items.js';

export type Binding = Pick<State,'session'|'version'> & {validationId:string;revision:string;generatedRevision:string;profile:string};
type DecisionRequest = Binding & {itemId:string; fingerprint:string; decision:Decision; comment?:string;reason:string;input?:ValidationRequest};
type Start = {input:ValidationRequest;validationId:string;previous?:Binding};
export type ReviewRequest = Start | DecisionRequest | (Binding & {input:ValidationRequest});
type Session = State & {inputHash:string};
const sessions=new Map<string,Session>();
const ttl=30*60*1000;
const invalid=()=>new RequestError('INVALID_SCHEMA');
const stale=()=>new RequestError('STALE_PROJECT');
function strict(value:unknown,fields:string[]) {
  if (!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(k=>!fields.includes(k))) throw invalid();
}
function identity(input:ValidationRequest) {
  const {project,revision,generatedRevision,settings,profile,provenance,files}=input;
  strict(input,['project','revision','generatedRevision','settings','profile','provenance','files']);
  return hash([project,revision,generatedRevision,settings,profile,provenance,files]);
}
const keys=['session','version','validationId','revision','generatedRevision','profile'];
function current(binding:Binding) {
  const session=sessions.get(binding.session);
  if (!session || session.expires<=Date.now() || binding.version!==session.version ||
    binding.validationId!==session.validation.validationId || binding.revision!==session.validation.revision ||
    binding.generatedRevision!==session.validation.generatedRevision || binding.profile!==session.validation.profile) throw stale();
  return session;
}
function save(next:Session,prior?:Session) {
  if (prior && sessions.get(prior.session)!==prior) throw stale();
  bound(next.items.length+next.history.length,12000);
  bound(Buffer.byteLength(JSON.stringify(next)),8388608);
  sessions.delete(next.session);
  if (sessions.size>=8) sessions.delete(sessions.keys().next().value!);
  sessions.set(next.session,next);
  return summary(next);
}
async function build(input:ValidationRequest,prior?:Session,decision?:Item) {
  let baseline:Candidate|undefined;
  const validation=await validateProject(input,c=>{baseline=c;});
  if (!baseline) throw invalid();
  const {items,skips}=generate(validation,baseline);
  const history:Item[]=[...prior?.history ?? []];
  if (prior) {
    if (prior.validation.projectId!==validation.projectId) throw stale();
    const remaining=new Set(items.map(i=>i.id));
    for (const old of prior.items) {
      const i=old.id===decision?.id ? decision : old;
      if (!i.decision && i.status!=='BLOCKED') continue;
      const fixed=(i.status==='BLOCKED' || i.decision==='REMOVE_SKIP') && !remaining.has(i.id) &&
        validation.revision===i.revision && validation.profile===i.profile && !validation.securityFindings.length &&
        (i.decision==='REMOVE_SKIP' || validation.status==='STRUCTURALLY_VALID');
      history.push({...i,status:fixed?'RESOLVED':'STALE'});
    }
  }
  const state:Session={items,skips,history,validation,conversionStatus:baseline.status,
    session:prior?.session ?? randomUUID(),version:(prior?.version ?? 0)+1,expires:Date.now()+ttl,inputHash:identity(input)};
  return state;
}
function note(value:unknown,required=false) {
  if (typeof value!=='string' || value.length>500 || (required && !value.trim()) || [...value].some(c=>c.charCodeAt(0)<9)) throw invalid();
  if (scanSecrets(value).length) throw new RequestError('SECURITY_REVIEW');
  return value.trim();
}
export async function review(action:string,body:unknown) {
  for (const [id,s] of sessions) if (s.expires<=Date.now()) sessions.delete(id);
  if (action==='review') {
    strict(body,['input','validationId','previous']);
    const request=body as Start;
    if (request.previous!==undefined) strict(request.previous,keys);
    const prior=request.previous ? current(request.previous):undefined;
    const next=await build(request.input,prior);
    if (next.validation.validationId!==request.validationId) throw stale();
    if (prior && prior.validation.validationId===next.validation.validationId && prior.inputHash===next.inputHash) {
      if (sessions.get(prior.session)!==prior) throw stale();
      return {review:summary(prior)};
    }
    return {review:save(next,prior)};
  }
  if (action!=='complete' && action!=='decision') throw invalid();
  strict(body,[...keys,'input',...action==='decision'?['decision','reason','comment','itemId','fingerprint']:[]]);
  const request=body as DecisionRequest;
  const state=current(request);
  if (state.completed) throw stale();
  const gates=summary(state);
  const now=new Date().toISOString();
  const next={...state,version:state.version+1,expires:Date.now()+ttl};
  if (action==='complete') {
    if (!request.input || identity(request.input)!==state.inputHash) throw stale();
    if (!gates.canComplete) throw invalid();
    const validation=await validateProject(request.input);
    if (hash(validation)!==hash(state.validation)) throw stale();
    return {review:save({...next,completed:now},state)};
  }
  const item=state.items.find(i=>i.id===request.itemId);
  if (!item || item.status!=='PENDING' || item.fingerprint!==request.fingerprint) throw invalid();
  const {decision}=request;
  if (!['ACCEPTED','REJECTED','MANUAL_CORRECTION_REQUIRED','REMOVE_SKIP'].includes(decision) ||
    (decision==='REMOVE_SKIP' && (!gates.canRelease || item.category!=='MIGRATION_SKIP')) ||
    (item.category==='MIGRATION_SKIP' && decision==='ACCEPTED')) throw invalid();
  const reviewed:Item={...item,decision,status:decision==='REMOVE_SKIP'?'RESOLVED':decision,
    timestamp:now,decisionReason:note(request.reason,true),comment:note(request.comment ?? '')};
  if (decision==='REMOVE_SKIP' || (item.category==='AI_MAPPING' && decision==='REJECTED')) {
    if (!request.input || identity(request.input)!==state.inputHash) throw stale();
    const input=await changeMapping(request.input,item);
    const updated=await build(input,state,reviewed);
    if (decision==='REMOVE_SKIP' && (updated.skips.some(s=>s.executionId===item.executionId) ||
      updated.items.some(i=>i.severity==='BLOCKER'))) throw stale();
    if (decision==='REJECTED' && !updated.validation.steps.some(s=>s.stepId===item.stepId &&
      s.executionId===item.executionId && s.origin==='UNRESOLVED')) throw stale();
    return {review:save(updated,state),update:{file:input.files.find(f=>f.path===item.path)!,
      provenance:input.provenance,report:updated.validation}};
  }
  if (request.input!==undefined) throw invalid();
  return {review:save({...next,items:state.items.map(i=>i===item?reviewed:i)},state)};
}
export type ReviewResponse = {ok:true;requestId:string} & Awaited<ReturnType<typeof review>>;



export function exportReview(binding:Binding,input:ValidationRequest,validation:ProjectValidationReport) {
  strict(binding,keys);
  const state=current(binding);
  if (identity(input)!==state.inputHash || hash(validation)!==hash(state.validation)) throw stale();
  return summary(state);
}
