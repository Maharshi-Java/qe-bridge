import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { convertKarate } from '../packages/conversion-core/src/index.js';

function convert(source: string, filename = 'demo.feature') {
  const result = convertKarate(source, filename);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result;
}

function fixture(name: string) {
  return convert(readFileSync(`samples/karate/${name}.feature`, 'utf8'), name + '.feature');
}

test.each(['advanced', 'unresolved'])('matches the compiled %s fixture', name => {
  expect(fixture(name).code).toBe(readFileSync(`samples/playwright/${name}.spec.ts`, 'utf8').replaceAll('\r\n', '\n'));
});

test('expands each Examples block with inherited tags and isolated Background execution', () => {
  const { scenarios, steps, complete, code } = fixture('advanced');
  expect(complete).toBe(true);
  expect(scenarios.map(s => s.title)).toEqual(['Create 1', 'Create 2', 'Create 9', 'List']);
  expect(scenarios.map(s => s.examplesLine)).toEqual([28, 28, 34, undefined]);
  expect(scenarios.map(s => s.examplesRow?.line)).toEqual([30, 31, 36, undefined]);
  expect(scenarios[2].tags).toEqual(['@api', '@change', '@large']);
  expect(scenarios[3].tags).toEqual(['@api']);
  expect(code.match(/const v4_base/g)).toHaveLength(4);
  for (const s of scenarios) {
    const run = steps.filter(step => step.executionId === s.executionId);
    expect(run.map(step => step.order)).toEqual(run.map((_, i) => i + 1));
    expect(run.filter(step => step.background).map(step => step.line)).toEqual([4, 5, 6]);
    expect(run.every(step => step.generatedLines.length && step.status === 'CONVERTED')).toBe(true);
  }
  expect(steps.filter(s => s.line === 5)[0].generatedLines).toHaveLength(2);
});

test('source IDs are stable across rows and generated references point to final code', () => {
  const result = fixture('advanced');
  expect(fixture('advanced').steps).toEqual(result.steps);
  const status = result.steps.filter(s => s.line === 15);
  expect(new Set(status.map(s => s.stepId)).size).toBe(1);
  expect(new Set(status.map(s => s.examplesRowId)).size).toBe(3);
  expect(status[1]).toMatchObject({
    filename: 'advanced.feature', keyword: 'Then', text: 'status <code>', resolvedText: 'status 202',
  });
  const lines = result.code.split('\n');
  const mappings = result.assertions.filter(a => a.line === 15);
  expect(new Set(mappings.map(a => a.assertionId)).size).toBe(1);
  expect(mappings[1].stepId).toBe(status[1].stepId);
  expect(lines[mappings[1].generatedLines[0] - 1]).toContain('response14.status()).toBe(202)');
  const each = result.assertions.find(a => a.line === 19)!;
  expect(each.type).toBe('match each');
  expect(each.generatedLines.map(n => lines[n - 1]).join('\n')).toContain('nonEmptyArray');
  expect(each.generatedLines.length).toBeGreaterThan(3);
});

test('references, payload, headers, shallow containment and markers retain their checks', () => {
  const { code } = fixture('advanced');
  for (const fragment of [
    '"id":v10_id', 'readField(v6_defaults, ["label"])', 'data: v11_payload',
    'headerValues(response14.headersArray(), "content-type")?.[0]', '["note"])).toBeNull()',
    '["absent"])).toBeUndefined()', 'await check(item, true)', 'if (exact)', '["key"]) != null', '["extra"]) != null',
    'expectContains(readField(body14, ["labels"]), ["demo","sample"])',
    'isDeepStrictEqual(item, value)', 'readField(body14, ["meta","label"])',
  ]) expect(code).toContain(fragment);
});

test('partial assertions retain supported checks without claiming full equivalence', () => {
  const r = fixture('unresolved');
  expect(r.complete).toBe(false);
  expect(r.partiallyConverted.map(s => s.line)).toEqual([5, 11, 12]);
  expect(r.unsupported.map(s => s.line)).toEqual([6, 7, 13]);
  expect(r.assertions.map(a => a.line)).toEqual([5, 6, 8, 13]);
  expect(r.assertions[0].status).toBe('PARTIALLY_CONVERTED');
  expect(r.assertions[0].reason).toContain('Unsupported marker');
  expect(r.assertions[1].generatedLines).toEqual([]);
  expect(r.code.split('\n')[r.assertions[2].generatedLines[0] - 1]).toContain('toBe(200)');
  expect(r.code.match(/test.skip/g)).toHaveLength(2);
  expect(r.code).not.toContain('read(');
});

test('isolates variables and preserves unsupported assertions and orphan steps', () => {
  const r = convert('Feature: Scope\nScenario: A\n* def x = 1\n* assert x == 1\nScenario: B\n* assert x == 1');
  expect(r.scenarios.map(s => s.status)).toEqual(['CONVERTED', 'UNSUPPORTED']);
  expect(r.assertions.map(a => a.status)).toEqual(['CONVERTED', 'UNSUPPORTED']);
  expect(convert('Feature: Empty\nBackground:\n* def x = 1').unsupported[0].line).toBe(3);
});

test('does not evaluate or emit dynamic payload code', () => {
  const result = convert("Feature: Demo\nScenario: Demo\n* def x = { key: '#(runSomething())' }\n* match x == '#present'");
  expect(result.unsupported).toHaveLength(2);
  expect(result.code).not.toContain('runSomething');
});
test('flags missing HTTP context as failed and maps the failed status assertion', () => {
  const result = convert('Feature: Invalid\nScenario: Context\n* method get\n* status 200');
  expect(result.failed.map(s => s.line)).toEqual([3, 4]);
  expect(result.assertions[0].status).toBe('FAILED');
  expect(result.scenarios[0].status).toBe('FAILED');
  expect(result.complete).toBe(false);
});

test('supports bare references inside JSON and preserves exact nested containment', () => {
  const result = convert(`Feature: Nested
Scenario: Shapes
  * def id = 3
  * def body = { nested: { ids: [id, 4] }, value: id }
  * match body contains { nested: { ids: [3, 4] } }
  * match body.value == '#present'
  * match body.missing == '#notpresent'`);
  expect(result.complete).toBe(true);
  expect(result.code).toContain('"ids":[v3_id,4]');
  expect(result.code).toContain('expectContains(v4_body, {"nested":{"ids":[3,4]}})');
  expect(result.code).toContain('toStrictEqual(value)');
  expect(result.code).toContain('toBeDefined()');
  expect(result.code).toContain('toBeUndefined()');
});
test('preserves intentional skips and flags unsupported execution tags', () => {
  const result = convert('Feature: Tags\n@ignore\nScenario: A\n* assert 1 == 1\n@setup\nScenario: B\n* assert 2 == 2');
  expect(result.code.match(/test.skip/g)).toHaveLength(2);
  expect(result.scenarios.map(s => s.status)).toEqual(['CONVERTED', 'PARTIALLY_CONVERTED']);
  expect(result.warnings).toEqual([{ code: 'UNSUPPORTED_TAG', line: 5, text: '@setup' }]);
  expect(result.complete).toBe(false);
});

test('retains original doc strings and resolves row-specific payloads independently', () => {
  const result = convert(`Feature: Bodies
Scenario Outline: Record <name>
  * url 'https://demo.invalid'
  * request
    """
    { "name": "<name>" }
    """
  * method post
Examples:
  | name |
  | red  |
  | blue |`);
  expect(result.complete).toBe(true);
  const bodies = result.steps.filter(step => step.command === 'request');
  expect(bodies[0].docString?.content).toContain('<name>');
  expect(bodies[1].resolvedDocString).toContain('blue');
  expect(result.scenarios[1].examplesHeader?.cells).toEqual(['name']);
  expect(result.code).toContain('data: {"name":"red"}');
  expect(result.code).toContain('data: {"name":"blue"}');
});

test.each(['method head','url missing\n* method post','request unknown\n* method post','header X = unknown\n* method post'])('failed request never reuses an earlier response: %s', bad=>{
  const c=convert("Feature: Requests\nScenario: Two\n* url 'https://demo.invalid'\n* method get\n* status 200\n* "+bad+"\n* status 401");
  expect(c.code).not.toContain('request.post(');
  expect(c.code).not.toContain('toBe(401)');
  expect(c.steps.at(-1)?.status).toBe('FAILED');
});

test("timestamp is declared once and Examples header objects preserve empty and populated rows",()=>{
  const c=convert(`Feature: Requests
Scenario Outline: Send <case>
* def bio = 'Updated ' + new Date().toISOString()
* url 'https://demo.invalid'
* headers requestHeaders
* request { user: { bio: '#(bio)' } }
* method put
* status 200
* match response.user.bio == bio
Examples:
| case | requestHeaders |
| missing | {} |
| valid | {"Accept":"application/json"} |`);
  expect(c.code.match(/new Date/g)).toHaveLength(2);
  expect(c.code.match(/request.put/g)).toHaveLength(2);
  expect(c.code.match(/application\/json/g)).toHaveLength(1);
  expect(c.complete).toBe(true);
});

test('a fresh request recovers after a failed method without retaining rejected headers',()=>{
  const c=convert(`Feature: Recovery
Scenario: Retry
* url 'https://first.invalid'
* header Accept = 'one'
* headers {accept:'two'}
* method get
* status 200
* url 'https://second.invalid'
* def hdr = {Accept:'three'}
* headers hdr
* method get
* status 201`);
  expect(c.code).not.toContain('first.invalid');
  expect(c.code).toContain('second.invalid');
  expect(c.code).toContain('toBe(201)');
  expect(c.assertions.map(a=>a.status)).toEqual(['FAILED','CONVERTED']);
});

test('ordered response comparisons preserve operator, request stage and array or string length checks',()=>{
  const c=convert("Feature: Comparisons\nScenario: Check\n* url 'https://demo.invalid'\n* method get\n* assert response.user.token.length > 0\n* assert response.count >= 2\n* assert response.items.length <= 10\n* assert response.rate < 0.25");
  expect(c.complete).toBe(true);
  for(const matcher of ['toBeGreaterThan(0)','toBeGreaterThanOrEqual(2)','toBeLessThanOrEqual(10)','toBeLessThan(0.25)']) expect(c.code).toContain(matcher);
  expect(c.code).toContain('expect(checkedLength(');
  const bad=convert("Feature: Comparisons\nScenario: Check\n* assert response.count > 1\n* assert response.items.length > compute()");
  expect(bad.complete).toBe(false);
  expect(bad.code).not.toContain('toBeGreaterThan');
});
