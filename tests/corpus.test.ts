import {expect,test} from 'vitest';
import {convertKarate,validateConversion} from '../packages/conversion-core/src/index.js';
import {requests,assertions,expressions,negatives,workflows} from './corpus.js';
import {readInput} from '../backend/src/contracts.js';
import {processFile} from '../backend/src/service.js';

import {convertProject} from '../backend/src/convert-project.js';
import {project} from '../backend/src/project.js';
import {validateProject} from '../backend/src/validate-project.js';
import {revisionOf} from '../backend/src/provenance.js';
import type {Profile} from '../backend/src/profiles.js';

const positive=[...requests,...assertions,...expressions];
test('fixture inventory has unique names and source bodies',()=>{
  const all=[...positive,...negatives,...workflows];
  expect([requests,assertions,expressions,negatives,workflows].map(a=>a.length)).toEqual([60,30,30,30,5]);
  expect(new Set(all.map(f=>f.name)).size).toBe(155);
  expect(new Set(all.map(f=>f.source.split('\n').slice(2).join('\n'))).size).toBe(155);
});

test.each([...positive,...negatives])('deterministic corpus $name',fixture=>{
  const c=convertKarate(fixture.source,fixture.name+'.feature');
  if(!c.ok) throw Error('Fixture parse failed');
  const report=validateConversion(c,{typeCheck:false});
  expect(report.securityFindings).toEqual([]);
  expect(report.typescript.syntaxValid).toBe(true);
  if(negatives.includes(fixture)){
    expect(c.complete).toBe(false);
    expect(c.code).toContain('test.skip');
    expect(report.unresolvedItems.length).toBeGreaterThan(0);
    return;
  }
  expect(c.complete).toBe(true);
  expect(report.parity).toMatchObject({total:1,matched:1});
  expect(c.steps.every(s=>s.status==='CONVERTED' && s.generatedLines.length>0)).toBe(true);
  const request=requests.find(r=>r.name===fixture.name);
  if(request) expect(c.code).toContain('await request.'+request.method+'(');
});
const services={environment:{},transport:async()=>{throw Error('Unexpected provider request');}};
test.each(workflows)('single file service $name',async ({name,source,count})=>{
  const input={filename:name+'.feature',source};
  const options={mode:'deterministic',aiOptIn:false} as const;
  const result=await processFile('convert',readInput(input,'convert',false),options,services);
  if(result.operation!=='convert') throw Error('Expected conversion');
  expect(result.report.ai.attempted).toBe(false);
  expect(result.report.parity).toMatchObject({total:count,matched:count});
  expect(result.report.typescript.diagnostics).toEqual([]);
  expect(result.complete).toBe(true);
  const check=await processFile('validate',readInput({...input,generatedCode:result.generatedCode},'validate',false),options,services);
  if(check.operation!=='validate') throw Error('Expected validation');
  expect(check.report.parity.matched).toBe(count);
},30000);





async function prepare(profile:Profile){
  const input={name:'synthetic',files:workflows.map(({name,source})=>({
    path:'api/'+name+'.feature',data:Buffer.from(source).toString('base64')
  }))};
  const original={project:input,revision:project(input,false).revision,profile};
  const c=await convertProject(original,services,true);
  const files=c.files.map(({path,content})=>({path,content}));
  const revision=()=>revisionOf(original.revision,profile,c.settings,files);
  function edit(name:string,change:(text:string)=>string){
    const file=files.find(f=>f.path.endsWith('/'+name+'.spec.ts'))!;
    const next=change(file.content);
    expect(next).not.toBe(file.content);
    file.content=next;
  }
  return {c,edit,check:(generatedRevision=revision())=>validateProject({...original,files,generatedRevision})};
}

test.each(['standard','fixture','api-client'] as const)('static workflow parity in %s',async profile=>{
  const p=await prepare(profile);
  expect(p.c.summary.converted).toBe(5);
  expect(p.c.assertionOrigins).toHaveLength(17);
  expect(p.c.assertionOrigins.every(a=>a.origin==='DETERMINISTIC')).toBe(true);
  const r=await p.check();
  expect(r.typescript.diagnostics).toEqual([]);
  expect(r.metrics.expandedExecutions).toBe(6);
  expect(r.metrics.assertions).toMatchObject({matched:17,total:17});
  expect(r.metrics.requests.total).toBeGreaterThan(0);
  expect(r.metrics.requests.matched).toBe(r.metrics.requests.total);
  expect(r.steps.every(s=>s.status==='MATCHED')).toBe(true);
  expect(r.status).toBe('STRUCTURALLY_VALID');
  expect(r.runtimeVerification).toBe('NOT_PERFORMED');
},60000);

test('edits invalidate evidence and expose payload, slug, ordering and assertion changes',async()=>{
  const p=await prepare('standard');
  const before=await p.check();
  p.edit('preferences',s=>s.replace('"night"','"light"'));
  p.edit('articles',s=>s.replace(/String\(v\d+_slug\)/,'String("other")'));
  p.edit('profile',s=>s.replace(/( {4}const response\d+ = await request.put[^\n]+)([\s\S]*?)( {4}const response\d+ = await request.get[^\n]+)/,'$3$2$1'));
  p.edit('search',s=>s.replace(/^.*expect\(Array\.isArray.*$/m,''));
  await expect(p.check(p.c.generatedRevision)).rejects.toBeDefined();
  const after=await p.check();
  expect(after.validationId).not.toBe(before.validationId);
  expect(after.status).not.toBe('STRUCTURALLY_VALID');
  for(const name of ['preferences','articles','profile']){
    expect(after.requests.some(r=>r.source==='api/'+name+'.feature' && r.status!=='MATCHED'),name).toBe(true);
  }
  expect(after.assertions.some(a=>a.source==='api/search.feature' && a.status==='MISSING')).toBe(true);
  expect(after.assertions.filter(a=>a.source==='api/pagination.feature' && a.status==='MATCHED')).toHaveLength(4);
},60000);



test('all positive syntax cases compile together with their mapped assertions',()=>{
  const source=['Feature: Combined',...positive.map(f=>f.source.slice(f.source.indexOf('Scenario:')))].join('\n');
  const result=convertKarate(source,'combined.feature');
  if(!result.ok) throw Error('Could not parse combined corpus');
  const r=validateConversion(result);
  expect(r.typescript.typeChecked).toBe(true);
  expect(r.typescript.diagnostics).toEqual([]);
  expect(r.parity).toMatchObject({matched:120,total:120});
  expect(r.securityFindings).toEqual([]);
},30000);

