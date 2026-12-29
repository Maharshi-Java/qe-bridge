import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parseKarate } from '../packages/conversion-core/src/index.js';

function fixture(name: string) {
  const result = parseKarate(readFileSync(`samples/karate/${name}.feature`, 'utf8'));
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  expect(result.warnings).toEqual([]);
  return result.feature;
}

test('preserves GET headings, tags, background and ordered steps', () => {
  const feature = fixture('get');
  expect(feature).toMatchObject({
    name: 'Read demo items', line: 2,
    tags: [{ name: '@api', line: 1 }, { name: '@read', line: 1 }],
    background: { line: 3, steps: [{ keyword: '*', line: 4, command: 'url' }] },
    scenarios: [{
      name: 'Read one item', line: 7, kind: 'scenario', tags: [{ name: '@smoke', line: 6 }],
      steps: [
        { keyword: 'Given', text: "path 'items', 1", line: 8 },
        { keyword: 'When', command: 'method', text: 'method get', line: 9 },
        { keyword: 'Then', command: 'status', line: 10 },
        { keyword: 'And', command: 'match', text: 'match response.id == 1', line: 11 },
      ],
    }],
  });
});

test('retains multiline POST bodies and guest login assertions', () => {
  expect(fixture('post').scenarios[0].steps[1]).toMatchObject({
    command: 'request', docString: { line: 5, content: '{ "name": "sample" }' },
  });
  expect(fixture('login').scenarios[0].steps.at(-1)?.text).toBe("match response.role == 'guest'");
});

test('keeps scenarios and unexpanded outline rows in source order', () => {
  const scenarios = fixture('multiple').scenarios;
  expect(scenarios.map(s => s.kind)).toEqual(['scenario', 'outline']);
  expect(scenarios[1]).toMatchObject({
    name: 'Find <id>', line: 8, tags: [{ name: '@lookup', line: 7 }],
    examples: [{
      name: 'Known and missing', line: 15, tags: [{ name: '@demo', line: 14 }],
      header: { line: 16, cells: ['id', 'code'] },
      rows: [{ line: 17, cells: ['1', '200'] }, { line: 18, cells: ['99', '404'] }],
    }],
  });
});

test('preserves unknown steps, tables and subsequent assertions', () => {
  const result = parseKarate('Feature: Demo\nScenario: Test\n* matchCustom x\n| a |\n* assert true');
  expect(result).toMatchObject({
    ok: true, warnings: [{ code: 'UNSUPPORTED_STEP', line: 3, text: 'matchCustom x' }],
    feature: { scenarios: [{ steps: [
      { command: 'unknown', text: 'matchCustom x', table: [{ cells: ['a'], line: 4 }] },
      { command: 'assert', line: 5 },
    ] }] },
  });
});

test.each([
  ['  \n', 'EMPTY_INPUT', 1],
  ['# comment', 'MISSING_FEATURE', 1],
  ['# demo\nScenario: missing feature', 'INVALID_SYNTAX', 2],
  ['Feature: Demo\nRule: Nested', 'UNSUPPORTED_RULE', 2],
])('reports %s as %s', (source, code, line) => {
  expect(parseKarate(source)).toMatchObject({
    ok: false, errors: expect.arrayContaining([
      expect.objectContaining({ code, line, column: expect.any(Number), message: expect.any(String) }),
    ]),
  });
});
