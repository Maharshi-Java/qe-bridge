import { expect, test } from 'vitest';
import { convertProject } from '../backend/src/convert-project.js';
import { project } from '../backend/src/project.js';
import { validateProject } from '../backend/src/validate-project.js';
import { revisionOf } from '../backend/src/provenance.js';
import { review } from '../backend/src/review.js';
import type { Item,ReviewReport,Decision } from '../backend/src/review-items.js';
import type { ValidationRequest } from '../backend/src/validate-project.js';

function input(entries: Record<string,string>) {
  const projectInput = { name: 'synthetic', files: Object.entries(entries).map(([path, text]) =>
    ({ path, data: Buffer.from(text).toString('base64') })) };
  return { project: projectInput, revision: project(projectInput,false).revision };
}

const scenario = (...steps: string[]) => 'Feature: Demo\nScenario: Check\n' + steps.map(s => '* ' + s).join('\n');
const basic = scenario("url 'https://demo.invalid'",'method get','status 200');

function bind(r:ReviewReport) {
  const {session,version,validationId,revision,generatedRevision,profile}=r;
  return {session,version,validationId,revision,generatedRevision,profile};
}
async function prepare(entries:Record<string,string>={'one.feature':basic}) {
  const source=input(entries);
  const c=await convertProject(source,{environment:{}},true);
  const files=c.files.map(({path,content})=>({path,content}));
  const request=()=>({...source,files,generatedRevision:revisionOf(c.revision,c.profile,c.settings,files)});
  return {request,file:files.find(f=>f.path.endsWith('.spec.ts'))!};
}
async function start(input:ValidationRequest,prior?:ReviewReport) {
  const {validationId}=await validateProject(input);
  return (await review('review',{input,validationId,previous:prior && bind(prior)})).review;
}
function decide(r:ReviewReport,i:Item,decision:Decision='ACCEPTED',input?:ValidationRequest) {
  return review('decision',{...bind(r),itemId:i.id,fingerprint:i.fingerprint,decision,reason:'Checked locally',input});
}
async function accept(r:ReviewReport) {
  for (const i of r.items) if (i.status==='PENDING' && i.category!=='MIGRATION_SKIP') r=(await decide(r,i)).review;
  return r;
}
test('binds decisions and completion, rejects fabricated outcomes, unknown items, conflicts and sensitive comments',async()=>{
  const p=await prepare(), input=p.request(), r=await start(input);
  expect(new Set(r.items.map(i=>i.id)).size).toBe(r.items.length);
  expect(r.status).toBe('NOT_REVIEWED');
  const i=r.items[0];
  const action={...bind(r),decision:'ACCEPTED',reason:'checked',fingerprint:i.fingerprint,itemId:i.id};
  for (const patch of [{itemId:'fake'},{profile:'fixture'},{revision:'x'},{generatedRevision:'y'},{validationId:'z'},
    {fingerprint:'bad'},{status:'REVIEW_COMPLETED'},{comment:'password = "SYNTHETIC_BLOCKED"'}])
    await expect(review('decision',{...action,...patch})).rejects.toBeDefined();
  await expect(review('complete',{...bind(r),input})).rejects.toBeDefined();
  const accepted=await accept(r);
  await expect(decide(r,i)).rejects.toBeDefined();
  await expect(decide(accepted,i)).rejects.toBeDefined();
  const done=(await review('complete',{...bind(accepted),input})).review;
  expect(done).toMatchObject({readiness:'READY_FOR_EXECUTION_REVIEW',runtimeVerification:'NOT_PERFORMED'});
  expect(done.items.every(i=>!!i.timestamp)).toBe(true);
  p.file.content+='\n// edited';
  const edited=await start(p.request(),done);
  expect(edited.manualFiles).toContain(p.file.path);
  expect(edited.counts.stale).toBe(done.items.length);
  expect(edited.readiness).toBe('NOT_READY');
  await expect(review('complete',{...bind(done),input})).rejects.toBeDefined();
},30000);

test('technical failures survive completion and cannot be accepted by a reviewer',async()=>{
  const p=await prepare({'one.feature':basic,'blocked.feature':scenario("call read('missing.feature')"),
    'global.feature':scenario("def a = karate.callSingle('one.feature')")});
  p.file.content=p.file.content.replace(/.*expect\(.*/,'const x: number = "bad";');
  const input=p.request(), r=await start(input);
  for (const category of ['DEPENDENCY','LIFECYCLE','TYPESCRIPT','ASSERTION'])
    expect(r.items.some(i=>i.status==='BLOCKED' && i.category===category)).toBe(true);
  await expect(decide(r,r.items.find(i=>i.status==='BLOCKED')!)).rejects.toBeDefined();
  const complete=(await review('complete',{...bind(await accept(r)),input})).review;
  expect(complete).toMatchObject({status:'REVIEW_COMPLETED_WITH_BLOCKERS',readiness:'NOT_READY'});
  expect(complete.findings).toEqual(r.findings);
},30000);

test('quarantines credentials and preserves ignore tags and skip blockers',async()=>{
  const p=await prepare({'one.feature':'@ignore\n'+basic});
  const r=await start(p.request());
  expect(r.skips[0]).toMatchObject({kind:'INTENTIONAL',removable:false});
  await expect(decide(r,r.items[0],'REMOVE_SKIP',p.request())).rejects.toBeDefined();
  p.file.content=p.file.content.replace('test.skip(','test(');
  const changed=await start(p.request(),r);
  expect(changed.items.some(i=>i.category==='SKIP' && i.status==='BLOCKED')).toBe(true);
  p.file.content+='\nconst password = "SYNTHETIC_BLOCKED";';
  const blocked=await start(p.request(),changed);
  expect(blocked.validationStatus).toBe('SECURITY_REVIEW');
  expect(JSON.stringify(blocked)).not.toContain('SYNTHETIC_BLOCKED');
  expect(blocked.canRelease).toBe(false);
},30000);

test('rejection and correction requests prevent readiness. Restored code resolves a technical finding after validation',async()=>{
  const p=await prepare(), code=p.file.content;
  const r=await start(p.request());
  const rejected=(await decide(r,r.items[0],'REJECTED')).review;
  const corrected=(await decide(rejected,r.items[1],'MANUAL_CORRECTION_REQUIRED')).review;
  expect(corrected.status).toBe('CHANGES_REQUIRED');
  p.file.content+='\nthrow new Error("never run");';
  const broken=await start(p.request(),corrected);
  expect(broken.counts.blocked).toBeGreaterThan(0);
  p.file.content=code;
  const fixed=await start(p.request(),broken);
  expect(fixed.counts.resolved).toBeGreaterThan(0);
  expect(fixed.readiness).toBe('NOT_READY');
},30000);

