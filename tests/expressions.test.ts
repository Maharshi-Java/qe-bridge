
import {expect,test} from 'vitest';
import {convertKarate,validateConversion,scanSecrets} from '../packages/conversion-core/src/index.js';

function convert(...steps:string[]){
  const source='Feature: Expressions\nScenario: Check\n'+steps.map(s=>'* '+s).join('\n');
  const c=convertKarate(source,'expressions.feature');
  if(!c.ok) throw new Error('Invalid synthetic fixture');
  return c;
}

test('one timestamp declaration feeds the POST body and expected title',()=>{
  const c=convert("def title = 'Article ' +Date.now()", "url 'https://demo.invalid'",
    "request {article:{title:'#(title)'}}",'method post','status 201','match response.article.title == title');
  expect(c.complete).toBe(true);
  expect(c.code.match(/Date\.now\(\)/g)).toHaveLength(1);
  expect(c.code).toContain('"title":v3_title');
  expect(c.code).toContain('toEqual(v3_title)');
  expect(c.steps[0].generatedLines).toHaveLength(1);
  expect(validateConversion(c,{typeCheck:false}).parity.matched).toBe(2);
});

test('typed operators preserve precedence, grouping, string operations and redeclaration',()=>{
  const c=convert('def n = 2','def x = 1 + n * 3','def y = (1 + n) * 3',
    "def label = ' demo '.trim().toUpperCase().replace('D','d')",
    "def n = label + (x - y / 2)","def valid = x < y && !(y <= 0)",
    "def result = valid ? n : 'missing'",'def items = [1,2]','def count = items.length + 1',
    "def today = 'date' + new Date().toISOString()",'def now = Date.now()',
    'def id = karate.uuid()','def fraction = Math.random()','def tag = id.toLowerCase() + now','def len = label.length','def size = len + 1',
    "def first = label[0].toUpperCase()", "def same = first === 'D' || size != 0");
  expect(c.complete).toBe(true);
  expect(c.code).toContain('(1 + (v3_n * 3))');
  expect(c.code).toContain('((1 + v3_n) * 3)');
  expect(c.code).toContain('v6_label + (v4_x - (v5_y / 2))');
  expect(c.code).toContain('v8_valid ? v7_n : "missing"');
  expect(c.code).toContain('crypto.randomUUID()');
  expect(c.code).toContain('Math.random()');
  expect(c.code).toContain('new Date().toISOString()');
  expect(validateConversion(c).typescript.diagnostics).toEqual([]);
},30000);

test.each(['missing + 1',"true + 1","'1' - 2",'new Date(1).toISOString()','Date.now(1)',
  'Date.now() + unknown()', 'Date.now(); trigger()', 'Date.now() as number', 'Date?.now()',
  'Date["now"]()', 'Math.random(42)', 'Java.type("x")','1 +', 'x = 3', 'globalThis.process.env.X',
  '(() => 1)()', '1 + Infinity', 'true ? 1 : "other"', 'false && trigger()', '0 || 42',
  '1 + '.repeat(100)+'1', '('.repeat(90)+'1'+')'.repeat(90)])('unsupported expression case %# remains skipped',rhs=>{
  const c=convert('def value = '+rhs);
  expect(c.complete).toBe(false);
  expect(c.code).toContain('test.skip(');
  expect(c.code).not.toContain('_value =');
});

test('shadowed runtime names, invalid redefinitions and sibling variables stay unavailable',()=>{
  const c=convert('def Date = 4','def t = Date.now()','def x = 1','def x = unknown()','def z = x + 1',
    'def num = 8\nScenario: Other\n* def total = num * 2');
  expect(c.steps.map(s=>s.status)).toEqual(['CONVERTED','UNSUPPORTED','CONVERTED','UNSUPPORTED','UNSUPPORTED','CONVERTED','UNSUPPORTED']);
});

test('source expressions never run during static conversion',()=>{
  let touched=false;
  const target=globalThis as typeof globalThis & {qeAuditProbe?:()=>void};
  target.qeAuditProbe=()=>{touched=true;};
  try{
    const c=convert('def x = globalThis.qeAuditProbe()', 'def y = Date.now() + globalThis.qeAuditProbe()');
    expect(touched).toBe(false);
    expect(c.unsupported).toHaveLength(2);
    expect(c.code).not.toContain('qeAuditProbe');
  }finally{delete target.qeAuditProbe;}
});

test('typed definitions stay per execution across Examples',()=>{
  const c=convert("def row = 'r' + Date.now()\nScenario Outline: item <n>\n* def row = 'r' + (<n> * 2)\n* assert row == row\nExamples:\n| n |\n| 4 |\n| 6 |");
  expect(c.complete).toBe(true);
  expect(c.code).toContain('(4 * 2)');
  expect(c.code).toContain('(6 * 2)');
  expect(c.code.match(/Date\.now\(\)/g)).toHaveLength(1);
  expect(new Set(c.assertions.map(a=>a.executionId)).size).toBe(2);
});

test('a generated string expression cannot authorize a hardcoded token alias',()=>{
  const source="Feature: Demo\nScenario: Check\n* def auth = 'synthetic' + 'only'\n* header Authorization = 'Bearer ' + auth";
  expect(scanSecrets(source).some(f=>f.category==='TOKEN')).toBe(true);
});
