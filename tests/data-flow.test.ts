import {expect,test} from 'vitest';
import {convertKarate,validateConversion} from '../packages/conversion-core/src/index.js';

function check(...steps:string[]){
  const source="Feature: Flow\nScenario: Check\n* url 'https://demo.invalid'\n"+steps.map(s=>'* '+s).join('\n');
  const c=convertKarate(source,'flow.feature');
  if(!c.ok) throw Error('Invalid fixture');
  return {code:c.code,matched:validateConversion(c,{typeCheck:false}).parity.matched};
}

test.each([
  ['set payload.n = 2','request payload'],
  ['def alias = payload','remove alias.n','request payload'],
  ['def alias = payload','request alias','set payload.n = 2'],
  ["def wrapper = {data:'#(payload)'}",'set payload.n = 2','request wrapper'],
  ['request payload','def alias = payload','set alias.n = 3'],
  ['request payload','set request.n = 2'],
  ['cookie session = value','request payload'],
  ['configure headers = custom','request payload'],
  ['multipart field name = value','request payload']
].map(steps=>({steps})))('blocks stale POST after $steps',({steps})=>{
  const result=check('def payload = {n:1}',...steps,'method post','status 201');
  expect(result.code).not.toContain('request.post');
  expect(result.matched).toBe(0);
});

test('reassignment creates a fresh binding without repairing the old alias',()=>{
  const result=check('def data = {n:1}','def old = data','def data = {n:2}','set old.n = 3',
    'request old','method post','status 201','request data','method put','status 200');
  expect(result.code).not.toContain('request.post');
  expect(result.code).toContain('request.put');
  expect(result.matched).toBe(1);
});

test('failed stage clears response while preserving earlier snapshots and later requests',()=>{
  const result=check('method get','def saved = response.id','request missing','method post',
    'match response.id == 1','path saved','method get','status 200');
  expect(result.matched).toBe(1);
  expect(result.code.match(/await request.get/g)).toHaveLength(2);
});

test('configuration persists across requests',()=>{
  expect(check('configure headers = custom','method get','status 200','method get','status 200').matched).toBe(0);
});

test('mutation through response alias invalidates body assertions',()=>{
  expect(check('method get','def copy = response','set copy.n = 3','match response.n == 3').matched).toBe(0);
});



test('Background aliases stay local to each scenario',()=>{
  const c=convertKarate(`Feature: Scope
Background:
* url 'https://demo.invalid'
* def payload = {n:1}
* def alias = payload
Scenario: Unsupported
* set alias.n = 2
* request payload
* method post
* status 201
Scenario: Independent
* request payload
* method post
* status 201`,'scope.feature');
  if(!c.ok) throw Error('Invalid fixture');
  expect(c.code.match(/await request.post/g)).toHaveLength(1);
  expect(validateConversion(c,{typeCheck:false}).parity.matched).toBe(1);
});

test('replacing a variable does not rewrite a staged request',()=>{
  const result=check('def data = {n:1}','request data','def data = {n:2}','set data.n = 3','method post','status 201');
  expect(result.code).toContain('data: v4_data');
  expect(result.matched).toBe(1);
});

test.each(['eval payload.n = 2','payload.n = 2','eval payload.items.push(2)'])('rejects unmodeled writes via %s',write=>{
  expect(check('def payload = {n:1,items:[]}',write,'request payload','method post','status 200').matched).toBe(0);
});

