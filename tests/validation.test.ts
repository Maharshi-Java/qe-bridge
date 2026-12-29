import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { convertKarate, scanSecrets, validateConversion } from '../packages/conversion-core/src/index.js';

function convert(source: string) {
  const result = convertKarate(source, 'demo.feature');
  if (!result.ok) throw new Error('Invalid test fixture');
  return result;
}
const sample = (name: string) => convert(readFileSync(`samples/karate/${name}.feature`, 'utf8'));
const syntax = { typeCheck: false };

test('full check resolves Playwright and maps every original expanded assertion', () => {
  const c = sample('advanced');
  const r = validateConversion(c);
  expect(r.status).toBe('STRUCTURALLY_VALID');
  expect(r.typescript).toMatchObject({ syntaxValid: true, typeValid: true, diagnostics: [] });
  expect(r.scenarios).toMatchObject({ original: 2, total: 4 });
  expect(r.steps.total).toBe(c.steps.length);
  expect(r.parity).toMatchObject({ total: 26, matched: 26, structuralCoverage: 1, verified: 0, unverified: 26 });
  expect(r.assertions.filter(a => a.sourceLine === 19).every(a => a.generated.length > 1)).toBe(true);
  expect(r.duplicates).toEqual({ definite: [], potential: [] });
}, 20000);

test('removing a check from one row leaves its sibling mappings intact after line shifts', () => {
  const c = sample('multiple');
  const code = '\n\n' + c.code.replace('expect(response11.status()).toBe(200);', '');
  const r = validateConversion(c, { ...syntax, code });
  expect(r.parity).toMatchObject({ total: 3, missing: 1, matched: 2, structuralCoverage: 2 / 3 });
  expect(r.unresolvedItems[0]).toMatchObject({
    category: 'MISSING_ASSERTION', filename: 'demo.feature', sourceLine: 12,
    examplesRowId: c.scenarios[1].examplesRowId, assertionId: c.assertions[1].assertionId,
    originalSyntax: 'Then status <code>', aiEligible: false,
  });
  expect(r.assertions[2].classification).toBe('MATCHED');
  expect(code.split('\n')[r.assertions[2].generated[0].line - 1]).toContain('404');
  expect(validateConversion(c, syntax).parity.missing).toBe(0);
});

test('one remaining expect cannot prove a compound match', () => {
  const c = sample('advanced');
  const code = c.code.replace(/.*toBeUndefined\(\);/, '');
  const r = validateConversion(c, { ...syntax, code });
  expect(r.parity.partial).toBe(1);
  expect(r.parity.partialCoverage).toBe(1 / 26);
  expect(r.unresolvedItems[0]).toMatchObject({ category: 'PARTIAL_CONVERSION', sourceLine: 18 });
  expect(r.unresolvedItems[0].generated.length).toBeGreaterThan(0);
});

test('a changed expected value is not matched by count or matcher name', () => {
  const c = sample('get');
  const r = validateConversion(c, { ...syntax, code: c.code.replace('toBe(200)', 'toBe(500)') });
  expect(r.parity).toMatchObject({ matched: 1, partial: 1, semanticVerification: 'UNVERIFIED' });
});

test('syntax-only validation and fresh full type diagnostics distinguish phases', () => {
  const c = sample('get');
  const code = c.code.replace('toBe(200)', 'unknownMatcher(200)');
  const s = validateConversion(c, { ...syntax, code });
  expect(s.typescript).toMatchObject({ typeChecked: false, syntaxValid: true, typeValid: null });
  const full = validateConversion(c, { code });
  expect(full.typescript.typeValid).toBe(false);
  expect(full.typescript.diagnostics[0]).toMatchObject({ phase: 'TYPE', sourceLine: 10, stepId: c.assertions[0].stepId });
  expect(full.typescript.diagnostics[0].code).toBeGreaterThan(0);
  expect(full.unresolvedItems.some(i => i.category === 'INVALID_GENERATED_CODE')).toBe(true);
  const broken = validateConversion(c, { ...syntax, code: c.code + 'const bad = ;' });
  expect(broken.typescript.syntaxValid).toBe(false);
  expect(broken.typescript.diagnostics[0].phase).toBe('SYNTAX');
  expect(broken.typescript.diagnostics[0].column).toBeGreaterThan(0);
  expect(validateConversion(c, syntax).typescript.diagnostics).toEqual([]);
}, 20000);

test('same-stage extra normalized checks are definite duplicates, distinct sources are potential', () => {
  const c = sample('get');
  const code = c.code.replace('toBe(200);', 'toBe(200); expect( response9.status() ).toBe( 200 );');
  const r = validateConversion(c, { ...syntax, code });
  expect(r.duplicates.definite).toHaveLength(1);
  expect(r.duplicates.definite[0].stepIds).toEqual([c.assertions[0].stepId]);
  expect(r.parity.total).toBe(2);
  const repeated = convert("Feature: Twice\nScenario: Demo\n* url 'https://demo.invalid'\n* method get\n* status 200\n* status 200");
  expect(validateConversion(repeated, syntax).duplicates.potential).toHaveLength(1);
});

test('identical checks at distinct request stages and in different rows are legitimate', () => {
  const c = convert(`Feature: Stages
Scenario Outline: Stage <id>
  * url 'https://demo.invalid'
  * method get
  * assert 1 == 1
  * method get
  * assert 1 == 1
Examples:
  | id |
  | a  |
  | b  |`);
  expect(validateConversion(c, syntax).duplicates).toEqual({ definite: [], potential: [] });
});

test('zero assertions are not scored as a pass or divided by zero', () => {
  const r = validateConversion(convert('Feature: Empty\nScenario: No checks\n* def x = 1'), syntax);
  expect(r.parity).toMatchObject({ total: 0, structuralCoverage: null, partialCoverage: null });
  expect(r.scenarios.executions[0].parity.total).toBe(0);
});

test('unresolved categories are stable and distinguish unsupported and partial assertions', () => {
  const c = sample('unresolved');
  const r = validateConversion(c, syntax);
  expect(r.parity).toMatchObject({ matched: 1, partial: 1, unsupported: 2 });
  expect(r.unresolvedItems.map(i => i.category)).toEqual(expect.arrayContaining([
    'UNSUPPORTED_STEP', 'UNSUPPORTED_ASSERTION', 'PARTIAL_CONVERSION', 'CONTEXT_REQUIRED',
  ]));
  expect(new Set(r.unresolvedItems.map(i => i.id)).size).toBe(r.unresolvedItems.length);
  expect(r.unresolvedItems).toEqual(validateConversion(c, syntax).unresolvedItems);
  expect(r.unresolvedItems.every(i => i.contextRequirements.length && !i.aiEligible)).toBe(true);
});

test('only a bounded assertion with valid local context is eligible', () => {
  const c = convert("Feature: Demo\nScenario: Row\n* url 'https://demo.invalid'\n* method get\n* match response contains deep { id: 3 }\n* custom operation");
  const r = validateConversion(c);
  expect(r.unresolvedItems.map(i => i.aiEligible)).toEqual([true, false]);
}, 20000);

test('security rules return no matched text and include custom and personal data rules', () => {
  const marker = ['demo', 'only', 'marker'].join('-');
  const input = [`API_KEY=${marker}`, `Authorization: Bearer ${marker}`, `password = '${marker}'`,
    '-----BEGIN PRIVATE KEY-----', 'demo@example.invalid', '123-45-6789', `process.env.DEMO = "${marker}"`].join('\n');
  const findings = scanSecrets(input, 'INPUT', [new RegExp(marker, 'g')]);
  expect(new Set(findings.map(f => f.category)).size).toBe(7);
  expect(JSON.stringify(findings).includes(marker)).toBe(false);
  expect(findings.every(f => f.redacted === '[REDACTED]')).toBe(true);
});

test('redacts the entire report including unsupported syntax, source comments and compiler messages', () => {
  const marker = ['synthetic', 'marker', 'only'].join('_');
  const c = convert(`# API_KEY=${marker}\nFeature: Test\nScenario: Demo\n* custom ${marker}`);
  const code = c.code + `\nconst password = ${marker};`;
  const r = validateConversion(c, { code });
  expect(r.status).toBe('SECURITY_REVIEW');
  expect(r.securityFindings.map(f => f.origin)).toEqual(expect.arrayContaining(['INPUT', 'OUTPUT']));
  expect(JSON.stringify(r).includes(marker)).toBe(false);
  expect(r.unresolvedItems.every(i => !i.aiEligible)).toBe(true);
}, 20000);
test('a missing stored mapping does not shrink the source denominator', () => {
  const c = sample('get');
  const result = validateConversion({ ...c, assertions: [], code: c.code.replace(/.*status\(\).*/, '') }, syntax);
  expect(result.parity).toMatchObject({ total: 2, matched: 1, missing: 1 });
  expect(result.assertions[0].assertionId).toBe(c.assertions[0].assertionId);
});

test('synthetic mock status defects fail the recovered literal status requirement', () => {
  const c = sample('get');
  const assertion = validateConversion(c, syntax).assertions[0];
  const statement = c.code.split('\n')[assertion.generated[0].line - 1].trim();
  expect(statement).toBe('expect(response9.status()).toBe(200);');
  const expected = Number(c.assertions[0].expected);
  const verify = (mock: { status: () => number }) => expect(mock.status()).toBe(expected);
  verify({ status: () => 200 });
  expect(() => verify({ status: () => 404 })).toThrow();
});

test('configured patterns in filenames do not leak through identifiers', () => {
  const filename = 'synthetic-private-name.feature';
  const c = convertKarate('Feature: Test\nScenario: Row\n* custom behavior', filename);
  if (!c.ok) throw new Error('Invalid test fixture');
  const report = validateConversion(c, { ...syntax, secretPatterns: [/synthetic-private-name/] });
  expect(JSON.stringify(report).includes(filename)).toBe(false);
  expect(report.securityFindings.length).toBeGreaterThan(0);
});
test('edited request setup or helper logic requires review despite unchanged assertion counts', () => {
  const c = sample('advanced');
  for (const code of [
    c.code.replace(/.*searchParams.set.*/, ''),
    c.code.replace('return values.length ? values : undefined;', 'return undefined;'),
  ]) {
    const r = validateConversion(c, { ...syntax, code });
    expect(r.parity.matched).toBe(26);
    expect(r.status).toBe('INCOMPLETE');
    expect(r.unresolvedItems.some(i => i.category === 'CONTEXT_REQUIRED')).toBe(true);
  }
});
