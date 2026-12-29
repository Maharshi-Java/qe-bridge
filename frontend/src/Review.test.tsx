import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, expect, test } from 'vitest';
import { migrateKarate } from '@qe-bridge/conversion-core';
import { currentResult, exportName, readFeatures, type DocumentState } from './api';
import { parameterize } from '../../backend/src/parameterize';
import { environmentTemplate, Remediations } from './SecurityFindings';
import { Review, type Tab } from './Review';

const filename = 'example.feature';
const source = `Feature: Demo
Scenario: Check
  * url 'https://demo.invalid'
  * method get
  * status 200
  * status 200
  * match response.id == '#number'
  * unknown <img src=x onerror=alert(1)>`;
let doc: DocumentState;

test('remediation displays scoped assertion uses and independent bindings without values',()=>{
  const items=parameterize(filename,"Feature: Demo\nBackground:\n* def email = 'demo@example.invalid'\nScenario: A\n* match response.email == email\nScenario: B\n* def other = 'demo@example.invalid'\n* match response.email == email")!.items;
  for(const project of [false,true]){
    const html=renderToStaticMarkup(<Remediations project={project} items={items} aiEnabled go={()=>{}} blockedFiles={[]} blockedFindings={0}/>);
    expect(html).toContain('2 executions');
    expect(html).toContain('L5 assertion');
    expect(html).toContain('Separate bindings');
    expect(html).toContain(items[0].variable+'=');
    expect(html).toContain('Groq blocked');
    expect(html).not.toContain('demo@');
  }
});

beforeAll(async () => {
  const result = await migrateKarate(source, { filename });
  if (!result.ok) throw new Error('Invalid sample');
  doc = { source, filename, code: result.code, converted: {
    ...result.conversion, remediations:[],environmentExample:'', deterministic: undefined, ok: true, filename, operation: 'convert', mode: 'deterministic', aiOptIn: false,
    featureId: result.conversion.steps[0].featureId, modeWarnings: [], generatedCode: result.code,
    unresolvedDependencies: [], report: result.report,
    summary: { steps: 6, scenarios: 1, unresolved: 1 },
  } };
}, 30000);

function panel(tab: Tab, file = doc) {
  return renderToStaticMarkup(<Review tab={tab} doc={file} select={() => {}} jump={() => {}} onReport={() => {}}/>);
}

test('summary keeps semantic verification distinct from backend structural coverage', () => {
  const html = panel('Summary');
  expect(html).toContain('100%');
  expect(html).toContain('Semantics unverified');
  expect(html).toContain('1 duplicate findings');
});

test('assertion rows retain source, duplicate, mapping and origin information', () => {
  const html = panel('Assertions');
  for (const value of ['* status 200', 'example.feature', 'L5', 'Potential duplicate', 'Deterministic', 'Matched']) {
    expect(html).toContain(value);
  }
});

test('unresolved source is escaped text with context, eligibility and required action', () => {
  const html = panel('Unresolved');
  expect(html).toContain('&lt;img');
  expect(html).not.toContain('<img');
  expect(html).toContain('Manual action');
  expect(html).toContain('AI ineligible');
  expect(html).toContain('UNSUPPORTED_STEP');
});

test('edited output invalidates all previous review tabs', () => {
  const edited = { ...doc, edited: true };
  expect(currentResult(edited)).toBeUndefined();
  expect(panel('Summary', edited)).toContain('Revalidate');
  expect(panel('Assertions', edited)).not.toContain('Matched');
});

test('file import retains valid UTF-8, reports duplicates, size and decoding failures', async () => {
  const result = await readFeatures([
    new File(['Feature: Sample'], 'one.feature'), new File(['x'], 'ONE.feature'),
    new File(['a'.repeat(64)], 'large.feature'), new File([new Uint8Array([255])], 'bad.feature'),
    new File(['one'], 'bad.txt'), new File(['two'], 'two.feature'),
  ], [], 5, 32);
  expect(result.files.map(f => f.filename)).toEqual(['one.feature', 'two.feature']);
  expect(result.errors).toHaveLength(4);
  expect(exportName('../my.test.feature')).toBe('-my-test.spec.ts');
  expect(exportName('demo.feature', true)).toBe('demo.report.json');
});


test('ISSUE-002 environment templates deduplicate shared names and reject values',()=>{
  expect(environmentTemplate(['TEST_EMAIL','TEST_EMAIL','TEST_TOKEN'])).toBe('TEST_EMAIL=\nTEST_TOKEN=\n');
  expect(environmentTemplate(['TEST_EMAIL=SYNTHETIC_ONLY'])).toBe('');
  expect(environmentTemplate([])).toBe('');
});
