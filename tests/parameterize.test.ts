import {test,expect} from 'vitest';
import {scanSecrets} from '@qe-bridge/conversion-core';
import {analyzeParameters,parameterize} from '../backend/src/parameterize.js';

const start="Feature: Signup\nBackground:\n* def email = 'alice@example.invalid'\nScenario: Signup\n";
const body="* def password = 'SYNTHETIC_ONLY'\n* request {email:'#(email)',password:'#(password)', n:1}\n* match response.email == email";
test('ISSUE-002 scoped string parameters are stable and redacted',()=>{
  const source=start+body+"\nScenario: Duplicate\n* def email = 'alice@example.invalid'";
  const p=parameterize('a/test.feature',source);
  expect(p).toEqual(parameterize('a/test.feature',source));
  expect(p?.items).toHaveLength(3);
  expect(new Set(p?.items.map(i=>i.variable)).size).toBe(3);
  expect(p?.items[0].variable).not.toBe(parameterize('b/test.feature',source)?.items[0].variable);
  expect(JSON.stringify(p)).not.toMatch(/alice@|SYNTHETIC_ONLY/);
  expect(p?.source).toContain('match response.email == email');
  expect(scanSecrets(p!.source)).toEqual([]);
  expect(parameterize('a/test.feature',p!.source)).toBeUndefined();
  expect(source).toContain('alice@');
});
test('ISSUE-002 JSON, authorization and Examples',()=>{
  const p=parameterize('x.feature',start+"* header Authorization = 'Bearer SYNTHETIC_ONLY'\n* request {password:'SYNTHETIC_ONLY',age:3}");
  expect(p?.items).toHaveLength(3);
  expect(p?.source).toContain('age:3');
  expect(parameterize('x.feature',"Feature: Outline\nScenario Outline: signup\n* def email = '<email>'\nExamples:\n| email |\n| a@example.invalid |\n| b@example.invalid |")?.items).toHaveLength(2);
});
test('ISSUE-002 expressions, markers and unsafe literals',()=>{
  expect(scanSecrets('{"password":"#(password)"}\nAnd match response.user.token == \'#string\'\nprocess.env.TEST_USER_PASSWORD')).toEqual([]);
  for(const bad of ["* def password = 123","* def password = 'a' + x","* def password = '-----BEGIN PRIVATE KEY-----'"])
    expect(parameterize('x.feature',start+bad)).toBeUndefined();
});


test('ISSUE-002 keeps typed and ambiguous Examples and dynamic configuration blocked',()=>{
  const outline="Feature: Outline\nScenario Outline: Demo\n* def password = '<password>'\nExamples:\n| password |\n| ";
  expect(scanSecrets(outline+'123 |').some(f=>f.line===6)).toBe(true);
  expect(parameterize('a.feature',outline+'123 |')).toBeUndefined();
  const alias=outline.replace('<password>','<value>').replace('| password |','| value |');
  expect(scanSecrets(alias+'SYNTHETIC_ONLY |').some(f=>f.line===6)).toBe(true);
  expect(parameterize('a.feature',alias+'SYNTHETIC_ONLY |')?.items[0].stepId).toContain('step:3');
  expect(parameterize('a.feature',outline+'SYNTHETIC_ONLY |')?.items[0].sourceLine).toBe(6);
  expect(parameterize('karate-config.js',"if (flag) {\nconfig.password = 'SYNTHETIC';\n}")).toBeUndefined();
  expect(scanSecrets("And match response.token == '#string'\n* def password = 'SYNTHETIC'")).toHaveLength(1);
});


test('Part 1 tracks background declarations, aliases, payloads, assertions and scenario shadowing',()=>{
  const source=(start+body+"\nScenario: Duplicate\n* def alias = email\n* request {email:'#(alias)'}\n* match response.email == alias"+
    "\nScenario: Independent\n* def email = 'alice@example.invalid'\n* match response.email == email").replaceAll('\n','\r\n');
  const result=analyzeParameters('accounts.feature',source);
  expect(result.status).toBe('PARAMETERIZED');
  expect(result).toEqual(analyzeParameters('accounts.feature',source));
  expect(result.source?.split('\r\n')).toHaveLength(source.split('\r\n').length);
  expect(source).toContain('alice@');
  expect(JSON.stringify(result)).not.toMatch(/alice@|SYNTHETIC_ONLY/);
  expect(result.configuration).toHaveLength(3);
  const [mail,password,other]=result.configuration;
  expect(mail.variable).not.toBe(other.variable);
  expect(mail.references.filter(r=>r.assertionId).map(r=>r.line)).toEqual([7,11]);
  expect(mail.references.filter(r=>r.command==='request').map(r=>r.line)).toEqual([6,10]);
  expect(other.references.filter(r=>r.assertionId).map(r=>r.line)).toEqual([14]);
  expect(password.references.some(r=>r.assertionId)).toBe(false);
  expect(result.manualReview.some(r=>r.reason==='CONFIRM_RELATIONSHIP')).toBe(true);
  expect(result.environmentExample).toBe(result.configuration.map(c=>c.variable+'=').join('\n'));
  expect(result.policy.groq).toBe('BLOCKED');
  expect(analyzeParameters('accounts.feature',result.source!).configuration).toEqual([]);
});

test('Part 1 maps JSON doc strings and complete authentication values without merging identical fields',()=>{
  const source="Feature: Request\nScenario: Submit\n* header Authorization = 'Bearer DEMO_ONLY'\n* def payload =\n"+
    '"""\n{"email":"demo@example.invalid","password":"FIXTURE_ONLY","n":4}\n"""\n* request payload\n* match response.email == payload.email';
  const result=analyzeParameters('signup.feature',source);
  expect(result.configuration).toHaveLength(3);
  expect(result.source).toContain('"n":4');
  expect(result.configuration.filter(c=>c.references.some(r=>r.assertionId)).map(c=>c.sourceLine)).toEqual([6]);
  expect(result.configuration[1].stepId).toContain(':step:4');
  expect(result.configuration[2].references.some(r=>r.assertionId)).toBe(false);
  expect(JSON.stringify(result)).not.toMatch(/demo@|FIXTURE_ONLY|DEMO_ONLY/);
});

test('Part 1 resolves name collisions without deriving suffixes from values',()=>{
  const filename='nested/a.feature';
  const source=start+body;
  const first=analyzeParameters(filename,source).configuration[0].variable;
  const collision=source+"\n* def "+first+" = 'reserved'";
  const one=analyzeParameters(filename,collision);
  const two=analyzeParameters(filename,collision.replace('alice@','another@'));
  expect(one.configuration[0].variable).toBe(first.replace(/_1$/,'_2'));
  expect(one.environmentExample).toBe(two.environmentExample);
  expect(one.environmentExample).not.toBe(analyzeParameters('other/a.feature',collision).environmentExample);
});

test('Part 1 isolates Examples row references, and refuses mixed interpolation',()=>{
  const source="Feature: Outline\nScenario Outline: signup\n* def email = '<email>'\n* match response.email == email\nExamples:\n| email |\n| a@example.invalid |\n| b@example.invalid |";
  const plan=analyzeParameters('a.feature',source);
  expect(plan.configuration.map(c=>c.references.find(r=>r.assertionId)?.examplesRowId)).toEqual(plan.items.map(i=>i.scope));
  expect(plan.configuration).toHaveLength(2);
  const mixed=analyzeParameters('a.feature',source.replace('Examples:',"* def label = 'prefix-<email>'\nExamples:"));
  expect(mixed.status).toBe('MANUAL_REVIEW_REQUIRED');
  expect(mixed.source).toBeUndefined();
});

test('Part 1 returns redacted decisions for clean, ambiguous and quarantined inputs',()=>{
  const head='Feature: Demo\nScenario: Read\n';
  for(const text of ["* header Authorization = 'Bearer ' + response.token","* request {password:'#(password)'}","* match response.token == '#string'","* def username = 'demo_user'"]) {
    expect(analyzeParameters('a.feature',head+text).status).toBe('NOT_APPLICABLE');
  }
  for(const text of ["* def password = 123","* def password = flag ? other : 'FIXTURE_ONLY'","* def password = 'FIXTURE_ONLY' + suffix"]) {
    const r=analyzeParameters('a.feature',head+text);
    expect(r.status).toBe('MANUAL_REVIEW_REQUIRED');
    expect(r.manualReview[0].sourceLine).toBe(3);
    expect(r.policy.conversion).toBe('BLOCKED');
    expect(JSON.stringify(r)).not.toContain('FIXTURE_ONLY');
  }
  for(const [path,source] of [['keys.pem','SYNTHETIC_ONLY'],['a.feature',start+'# -----BEGIN PRIVATE KEY-----'],['a.feature',start+'# gsk_'+'synthetic'.repeat(4)]]) {
    const r=analyzeParameters(path,source);
    expect(r.status).toBe('BLOCKED');
    expect(r.source).toBeUndefined();
    expect(r.environmentExample).toBe('');
    expect(r.policy).toMatchObject({parse:'BLOCKED',conversion:'BLOCKED',groq:'BLOCKED',export:'BLOCKED',runtime:'NOT_AUTHORIZED'});
    expect(JSON.stringify(r)).not.toMatch(/alice@|BEGIN PRIVATE|gsk_|SYNTHETIC_ONLY/);
  }
});

test('Part 1 keeps colliding Examples names valid after a security rescan',()=>{
  const source="Feature: Demo\nScenario Outline: Check\n* def password = '<password>'\nExamples:\n| password |\n| SYNTHETIC_ONLY |";
  const initial=analyzeParameters('a.feature',source);
  const reserved=initial.configuration[0].variable;
  const plan=analyzeParameters('a.feature',source+'\n# '+reserved);
  expect(plan.status).toBe('PARAMETERIZED');
  expect(plan.configuration[0].variable).not.toBe(reserved);
  expect(plan.configuration[0].references[0].examplesRowId).toBe(plan.items[0].scope);
  expect(scanSecrets(plan.source!)).toEqual([]);
  expect(parameterize('a.feature',plan.source!)).toBeUndefined();
});


test('partial plans retain only redacted progress and retry stable names after correction',()=>{
  const text=start+"* def password = 'DEMO_ONLY'\n* def password2 = createValue()\n* def password = build(value)";
  const plan=analyzeParameters('demo.feature',text);
  expect(plan.status).toBe('MANUAL_REVIEW_REQUIRED');
  if(plan.status==='PARAMETERIZED') throw Error('Unexpected admission');
  expect(plan.source).toBeUndefined();
  expect(plan.recovery.map(r=>r.status)).toEqual(['REPLACED','REPLACED']);
  expect(plan.remaining.map(r=>r.line)).toEqual([7]);
  expect(JSON.stringify(plan)).not.toMatch(/alice@|DEMO_ONLY|build\(/);
  const corrected=analyzeParameters('demo.feature',text.split('\n').slice(0,-1).join('\n'));
  expect(corrected.configuration.map(c=>c.variable)).toEqual(plan.recovery.map(r=>r.variable));
  expect(scanSecrets(corrected.source!)).toEqual([]);
  expect(parameterize('demo.feature',text)).toBeUndefined();
});

test('a residual alias value and excessive parameter counts cannot admit a working copy',()=>{
  const plan=analyzeParameters('a.feature',start+"* def password = 'DEMO_ONLY'\n# DEMO_ONLY");
  expect(plan.status).toBe('MANUAL_REVIEW_REQUIRED');
  if(plan.status!=='PARAMETERIZED') expect(plan.recovery.map(r=>r.status)).toEqual(['REPLACED','PENDING']);
  const tooMany=Array.from({length:129},(_,i)=>"* def email"+i+" = 's"+i+"@example.invalid'").join('\n');
  expect(parameterize('a.feature','Feature: Test\nScenario: Test\n'+tooMany)).toBeUndefined();
});
