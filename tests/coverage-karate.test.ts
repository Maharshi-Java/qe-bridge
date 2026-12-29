import {expect,test} from 'vitest';
import {convertKarate,validateConversion} from '../packages/conversion-core/src/index.js';

function convert(...steps:string[]){
  const source="Feature: Coverage\nScenario: Check\n* url 'https://demo.invalid'\n"+steps.map(s=>'* '+s).join('\n');
  const c=convertKarate(source,'coverage.feature');
  if(!c.ok) throw Error('Invalid fixture');
  return c;
}

test('query maps, updated JSON and numeric bounds retain mappings',()=>{
  const c=convert('def limit = 4',"params {page:2,limit:'#(limit)'}",'param offset = 0',
    'request {title:"Old"}',"set request.title = 'New'",'method post','status 201',
    'assert response.items.length <= limit');
  expect(c.complete).toBe(true);
  expect(c.steps.every(s=>s.generatedLines.length)).toBe(true);
  expect(c.code).toContain('searchParams.set("limit", String(v4_limit))');
  expect(c.code).toContain('["title"]: "New"');
  expect(c.code).toContain('toBeLessThanOrEqual(v4_limit)');
  expect(validateConversion(c).typescript.diagnostics).toEqual([]);
});

test('static configured headers persist, explicit settings apply once',()=>{
  const c=convert("configure headers = {Accept:'application/json'}","header X-Page = '1'",
    'method get','status 200','method get','status 200');
  expect(c.complete).toBe(true);
  expect(c.code.match(/application\/json/g)).toHaveLength(2);
  expect(c.code.match(/X-Page/g)).toHaveLength(1);
});

test('form fields preserve string references',()=>{
  const c=convert("def name = 'sample'","form field name = name","form field topic = 'example'",'method post','status 200');
  expect(c.complete).toBe(true);
  expect(c.code).toContain('form: { ["name"]: v4_name');
  expect(validateConversion(c).typescript.diagnostics).toEqual([]);
});

test.each([['params {q:[1,2]}'],['params {q:1}','param q = 2'],['request {}','set request.__proto__ = 2'],
  ['request {}','set request.deep.key = 2'],['request {}',"form field n = 'abc'"],
  ["form field n = 'abc'",'request {}'],['configure headers = dynamic'],
  ["configure headers = {Accept:'application/json'}","header accept = 'text/plain'"]
])('unsupported settings block affected request %s',(...steps)=>{
  const c=convert(...steps,'method post','status 200');
  expect(c.code).not.toContain('request.post');
  expect(validateConversion(c,{typeCheck:false}).parity.matched).toBe(0);
});

test('logging keeps a redacted event and never emits response contents',()=>{
  const c=convert('method get',"print 'Updated:', response.article",'status 200');
  expect(c.complete).toBe(true);
  expect(c.code).toContain('console.info("Karate print L5 [REDACTED]")');
  expect(c.code).not.toContain('Updated:');
  expect(c.code).not.toContain('.json()');
});

test.each(['print doSomething()','print missing',"print 'Label:', unresolved.value",
  'assert response.total > missing',"assert response.total < '4'"])('unknown or unsafe operation remains visible %s',step=>{
  const c=convert('method get',step);
  expect(c.complete).toBe(false);
  expect(c.code).toContain('test.skip');
});

