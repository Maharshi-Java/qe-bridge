import {expect,test} from 'vitest';
import {scanSecrets} from '@qe-bridge/conversion-core';
import {describeFindings} from '../../backend/src/security-findings';
import {suggestions} from './SyntheticRecovery';

function choices(text:string){
  return suggestions(text,describeFindings('demo.feature',scanSecrets(text),100));
}

test('synthetic alternatives identify scoped literals without returning their values',()=>{
  const rows=choices("Feature: Demo\nScenario: Check\n* def email = 'fake@example.invalid'\n* def password = 'SYNTHETIC_ONLY'\nAnd header Authorization = 'Bearer DEMO_ONLY'");
  expect(rows.map(r=>r.line)).toEqual([3,4,5]);
  expect(JSON.stringify(rows)).not.toMatch(/fake@|SYNTHETIC_ONLY|DEMO_ONLY/);
});

test('never suggest editing assertions, private keys, embedded documents or dynamic headers',()=>{
  expect(choices("Feature: Demo\nScenario: Check\n* match response.email == 'fake@example.invalid'\n* request\n\"\"\"\n# Basic checks\n\"\"\"\n* header Authorization = 'Bearer ' + response.token\n# -----BEGIN PRIVATE KEY-----")).toEqual([]);
});