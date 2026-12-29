import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { convertKarate } from '../packages/conversion-core/src/index.js';

function convert(source: string) {
  const result = convertKarate(source);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result;
}

function sample(name: string) {
  return convert(readFileSync(`samples/karate/${name}.feature`, 'utf8'));
}

test.each(['get', 'post', 'login', 'updates', 'multiple'])('matches expected output for %s', name => {
  const result = sample(name);
  const expected = readFileSync(`samples/playwright/${name}.spec.ts`, 'utf8').replaceAll('\r\n', '\n');
  expect(result.code).toBe(expected);
  expect(result.complete).toBe(true);
  if (result.complete) expect(result.warnings).toEqual([]);
});

test('maps the feature, scenario and background before GET and assertions', () => {
  const { code } = sample('get');
  expect(code).toContain('test.describe("Read demo items"');
  expect(code).toContain('test("Read one item"');
  expect(code).toContain('new URL(String("https://demo.invalid"))');
  expect(code).toContain('encodeURIComponent(String("items")), encodeURIComponent(String(1))');
  expect(code).toContain('await request.get(url9.href)');
  expect(code).toContain('expect(response9.status()).toBe(200)');
  expect(code).toContain('expect(readField(body9, ["id"])).toEqual(1)');
});

test('maps both doc strings and inline request bodies to POST data', () => {
  expect(sample('post').code).toContain('request.post(url8.href, { data: {"name":"sample"} })');
  expect(sample('login').code).toContain('request.post(url5.href, { data: {"mode":"guest"} })');
});

test('keeps def, query, header, body and assertion order across requests', () => {
  const { code } = sample('updates');
  const fragments = [
    'const v7_id = 7;', 'const v8_payload =', 'String(v7_id)',
    '.searchParams.set("expand", String("details"))',
    'request.put(url13.href, { headers: { ["X-Demo"]: String("sample") }, data: v8_payload })',
    '.toEqual(v7_id)', 'const v19_saved = readField(body13, ["id"]);',
    'String(v19_saved)', 'request.patch(url22.href, { data: {"active":false} })',
    'expect(readField(body22, ["active"])).toEqual(false)',
    'request.delete(url26.href);', 'expect(response26.status()).toBe(204)',
  ];
  let offset = 0;
  for (const fragment of fragments) {
    const index = code.indexOf(fragment, offset);
    expect(index, fragment).toBeGreaterThanOrEqual(offset);
    offset = index + fragment.length;
  }
  expect(code.match(/searchParams/g)).toHaveLength(1);
  expect(code.match(/const v3_base/g)).toHaveLength(2);
});

test.each([
  ['string', 'typeof readField(body13, ["name"])).toBe("string")'],
  ['number', 'typeof readField(body13, ["id"])).toBe("number")'],
  ['boolean', 'typeof readField(body13, ["active"])).toBe("boolean")'],
  ['array', 'Array.isArray(body31)'],
  ['object', 'Object.prototype.toString.call(readField(body31, ["0"]))'],
  ['null', 'expect(readField(body31, ["0","note"])).toBeNull()'],
])('maps #%s assertions', (_, fragment) => {
  expect(sample('updates').code).toContain(fragment);
});

test('expands static rows and keeps unsupported outlines incomplete', () => {
  const result = sample('multiple');
  expect(result.warnings).toEqual([]);
  expect(result.code).toContain('test("List items"');
  expect(result.code).toContain('test("Find 99"');
  expect(result.scenarios).toHaveLength(3);
  const dynamic = sample('unresolved');
  expect(dynamic.code).toContain('test.skip("Dynamic"');
  expect(dynamic.code).toContain('INCOMPLETE');
});

test('reports unknown steps and unsupported expressions without emitting executable source', () => {
  const result = convert(`Feature: Demo
Scenario: Unsupported
  * url 'https://demo.invalid'
  * def value = runSomething()
  * custom operation
  * method get
  * match response contains value
  * status 200`);
  expect(result.complete).toBe(false);
  expect(result.warnings).toEqual([4, 5, 7].map((line, i) => ({
    line, code: 'UNSUPPORTED_STEP',
    text: ['def value = runSomething()', 'custom operation', 'match response contains value'][i],
  })));
  expect(result.code).not.toContain('runSomething');
  expect(result.code).toContain('test.skip(');
  expect(result.code).toContain('expect(response6.status()).toBe(200)');
});

test('propagates parser failures and flags missing request context', () => {
  expect(convertKarate('')).toMatchObject({ ok: false, errors: [{ code: 'EMPTY_INPUT' }] });
  const result = convert('Feature: Demo\nScenario: Missing\n* method get\n* status 200\n* path 1');
  expect(result.warnings.map(w => w.line)).toEqual([3, 4, 5]);
  expect(result.complete).toBe(false);
});
