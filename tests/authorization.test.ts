import {expect,test} from 'vitest';
import {scanSecrets} from '@qe-bridge/conversion-core';
import {describeFindings} from '../backend/src/security-findings.js';
import {readInput} from '../backend/src/contracts.js';

const header = 'And header Authorization = ';
const row = "| invalid token | { Authorization: 'Bearer invalid-test-token' } |";
const outline = "Feature: Demo\nScenario Outline: Invalid session\n* def headers = <headers>\nExamples:\n| label | headers |\n"+row;

test('authorization scanner distinguishes complete runtime expressions from inline values',()=>{
  for(const value of ["'Bearer ' + loginResult.authToken",'"Bearer " + response.token',
    "'Bearer ' + authToken","'#(authToken)'",'loginResult.authToken','authToken',
    "'Bearer ' + auth.getToken()", 'getToken()',"'Basic ' + session.credentials"]) {
    expect(scanSecrets(header+value)).toEqual([]);
  }
  expect(scanSecrets('* def authToken = response.user.token\n'+header+"'Bearer ' + authToken")).toEqual([]);
  expect(scanSecrets(header+"'Bearer ' + response.token",'PROVIDER')).not.toEqual([]);
});

test('authorization scanner keeps ambiguous and hardcoded inputs blocked without duplicate assignment findings',()=>{
  for(const value of ["'Bearer SYNTHETIC_ONLY'","'Basic SYNTHETIC_ONLY'","'Bearer ' + 'SYNTHETIC_ONLY'",
    "resolve('SYNTHETIC_ONLY')","'Bearer ' + response.token + suffix","'Bearer ' + null","'plain-marker'"]) {
    const findings=scanSecrets('Feature: Demo\r\n'+header+value);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({category:'TOKEN',line:2,redacted:'[REDACTED]'});
    expect(JSON.stringify(findings)).not.toContain('SYNTHETIC_ONLY');
  }
  expect(scanSecrets(header+"'Bearer ' + response.token", 'INPUT', [/response/, /response/])).toHaveLength(1);
  expect(scanSecrets(header+"'Bearer synthetic@example.invalid'").map(f=>f.category).sort()).toEqual(['PERSONAL_DATA','TOKEN']);
  expect(scanSecrets(header+"'Bearer ' + response.token || 'SYNTHETIC_ONLY'")).toHaveLength(1);
});

test('authorization scanner flags negative fixtures for review even with synthetic classification',()=>{
  const findings=scanSecrets(outline);
  expect(findings).toHaveLength(1);
  const details=describeFindings('demo.feature',findings,100,'synthetic');
  expect(details[0]).toMatchObject({line:6,risk:'UNCERTAIN',pattern:'INVALID_TOKEN_FIXTURE',blocking:true,
    policy:{local:'BLOCKED',groq:'BLOCKED',export:'BLOCKED',runtime:'NOT_AUTHORIZED'}});
  expect(JSON.stringify(details)).not.toContain('invalid-test-token');
  expect(scanSecrets(row.replace('invalid-test-token','SYNTHETIC_ONLY'))[0].pattern).not.toBe('INVALID_TOKEN_FIXTURE');
  const cleaned=readInput({source:outline,filename:'demo.feature',parameterize:true},'parse',false);
  expect(cleaned.remediations).toHaveLength(1);
  expect(cleaned.remediations?.[0]).toMatchObject({sourceLine:6,reviewRequired:true,policy:{groq:'BLOCKED'}});
  expect(JSON.stringify(cleaned)).not.toContain('invalid-test-token');
  expect(scanSecrets(cleaned.source)).toEqual([]);
});


test('authorization scanner protects indirect literal credentials and keeps independent evidence',()=>{
  const source="* def value = 'SYNTHETIC_ONLY'\n* def alias = value\n"+header+"'Bearer ' + alias";
  expect(scanSecrets(source)).toMatchObject([{category:'TOKEN',line:3,pattern:'AMBIGUOUS_AUTH'}]);
  expect(scanSecrets("Authorization: Basic SYNTHETIC_ONLY")).toMatchObject([{pattern:'AUTH_LITERAL'}]);
  expect(scanSecrets("token = 'SYNTHETIC_ONLY'; // Basic example")).toHaveLength(2);
  expect(scanSecrets(header+"'Bearer ' + response.token\n* def password = 'SYNTHETIC_ONLY'")).toMatchObject([{line:2,category:'PASSWORD'}]);
  expect(scanSecrets('headers: { ["Authorization"]: String("Bearer SYNTHETIC_ONLY") }','OUTPUT')).toHaveLength(1);
});


test('descriptive schemes do not mask other evidence or unknown contexts',()=>{
  expect(scanSecrets("Feature: Basic checks\n# Basic checks\nScenario: Extract the user from bearer token")).toEqual([]);
  for(const line of ["Bearer token","* print 'Bearer token'",'# Basic YWJjOmRlZg==',
    'Scenario: Basic checks Bearer DEMO_ONLY','# Basic checks password = "DEMO_ONLY"',
    '# Basic checks -----BEGIN PRIVATE KEY-----','{"Authorization":"Bearer token"}',
    'config.auth = "Basic checks"']){
    expect(scanSecrets(line).length).toBeGreaterThan(0);
  }
  expect(scanSecrets("Scenario: Extract the user from bearer token",'PROVIDER')).not.toEqual([]);
  expect(scanSecrets("const password = process.env.TEST_PASSWORD;",'OUTPUT')).toEqual([]);
  expect(scanSecrets("const password = 'DEMO_ONLY';",'OUTPUT')).toMatchObject([{category:'PASSWORD'}]);
  expect(scanSecrets('{"token":"DEMO_ONLY"}','OUTPUT')).toMatchObject([{category:'TOKEN'}]);
});

test('authorization alias origins are scoped and fail closed for unresolved expressions',()=>{
  const use=header+"'Bearer ' + alias";
  for(const v of ['loginResult.authToken','response.token','process.env.TEST_TOKEN','getToken()']){
    expect(scanSecrets('* def auth = '+v+'\n* def alias = auth\n'+use)).toEqual([]);
  }
  for(const v of ["'DEMO_ONLY'","'DEMO_' + other",'unknown','makeToken(value)','{value: "DEMO_ONLY"}']){
    const findings=scanSecrets('* def auth = '+v+'\n* def alias = auth\n'+use);
    expect(findings.some(f=>f.line===3 && f.pattern==='AMBIGUOUS_AUTH')).toBe(true);
  }
  expect(scanSecrets("Background:\n* def alias = 'DEMO_ONLY'\nScenario: A\n* def alias = response.token\n"+use+"\nScenario: B\n"+use))
    .toMatchObject([{line:7,pattern:'AMBIGUOUS_AUTH'}]);
});

test('authorization aliases require provenance even through named token declarations',()=>{
  const source="Feature: Check\nScenario: Read\n* def authToken = 'DEMO_ONLY'\n* header Authorization = 'Bearer ' + authToken";
  expect(scanSecrets(source).some(f=>f.pattern==='AMBIGUOUS_AUTH')).toBe(true);
  const input=readInput({filename:'demo.feature',source,parameterize:true},'parse',false);
  expect(input.remediations).toHaveLength(1);
  expect(scanSecrets(input.source)).toEqual([]);
  expect(input.source).not.toContain('DEMO_ONLY');
  expect(scanSecrets("* def raw = 'DEMO_ONLY'\n* def authToken = raw")).toMatchObject([{line:2,pattern:'AMBIGUOUS_AUTH'}]);
  expect(scanSecrets(header+'unknown')).toHaveLength(1);
});

test('complete JVM environment references are local inputs only, never credential fallbacks',()=>{
  const lookup="conduitPassword: System.getenv('CONDUIT_PASSWORD')";
  expect(scanSecrets(lookup)).toEqual([]);
  expect(scanSecrets(lookup,'PROVIDER')).toHaveLength(1);
  for(const line of [lookup+" || 'synthetic'",lookup+" + suffix","password: System.getenv(name)",
    "password: System.getenv('APP_PASSWORD', 'synthetic')", "password: 'synthetic'",lookup+", password: 'synthetic'"])
    expect(scanSecrets(line).some(f=>f.category==='PASSWORD')).toBe(true);
  expect(scanSecrets(lookup+' // -----BEGIN PRIVATE KEY-----').some(f=>f.category==='PRIVATE_KEY')).toBe(true);
});
