import ts from 'typescript';
import { analyzeTypeScript } from './compiler.js';
import { bodyRef, literal } from './expressions.js';
import type { Candidate, MappingRequest } from './provider.js';
import type { UnresolvedItem } from './validate.js';
import { shape } from './validation-ast.js';

type Renderer = (body: string) => string[];
interface Plan {
  request: Readonly<MappingRequest>;
  alternatives: Renderer[];
}

const restricted = /(?:password|credential|account|bank|routing|swift|customer|token|secret|auth|email|phone|card|iban|private|address|ssn|__proto__|constructor|prototype)/i;

function safeLiteral(value: unknown, depth = 0): boolean {
  if (depth > 3) return false;
  if (typeof value === 'string') return /^[a-zA-Z][a-zA-Z0-9_-]{0,23}$/.test(value) && !restricted.test(value);
  if (typeof value === 'number') return Number.isSafeInteger(value) && Math.abs(value) <= 999999;
  if (typeof value === 'boolean' || value === null) return true;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return entries.length > 0 && entries.length <= 6 && entries.every(([key, v]) =>
    /^[a-zA-Z_]\w{0,31}$/.test(key) && !restricted.test(key) && safeLiteral(v, depth + 1));
}

// The provider sees one normalized condition, never a file, URL, variable
// definition, response sample, original filename or unrelated partial check.
export function planFor(item: UnresolvedItem, index: number): Plan | undefined {
  const text = item.resolvedSyntax;
  if (!item.aiEligible || !text || !item.assertionId || !item.stepId || !item.executionId) return;
  function plan(syntax: string, target: string, ...alternatives: Renderer[]): Plan {
    return { request: Object.freeze({
      itemId: 'item-' + index, stepId: 'step-' + index, assertionId: 'assertion-' + index,
      syntax, requiredBehavior: item.requiredBehavior, target,
      context: 'body is the current JSON response. Return only the missing check.',
    }), alternatives };
  }

  const deep = /^match response(?:\.([a-zA-Z_]\w*))? contains deep (\{.*\})$/.exec(text);
  if (deep && item.category === 'UNSUPPORTED_ASSERTION' && !restricted.test(deep[1] ?? '')) {
    const value = literal(deep[2]);
    if (!safeLiteral(value)) return;
    const expected = JSON.stringify(value);
    const path = deep[1] ? '.' + deep[1] : '';
    return plan(`match response${path} contains deep ${expected}`,
      `Use expect(body${path}).toMatchObject(object) with the original literal properties.`,
      body => [`expect(${body}${path}).toMatchObject(${expected});`]);
  }

  const unequal = /^match response\.([a-zA-Z_]\w*) != (.+)$/.exec(text);
  if (unequal && !restricted.test(unequal[1]) && item.category === 'UNSUPPORTED_ASSERTION') {
    const value = literal(unequal[2]);
    if (value !== '' && (!safeLiteral(value) || (value !== null && typeof value === 'object'))) return;
    const expected = JSON.stringify(value);
    const path = '.' + unequal[1];
    return plan(`match response${path} != ${expected}`,
      `Use expect(body${path}).not.toEqual(${expected}) or not.toBe with the same literal.`,
      body => [`expect(${body}${path}).not.toEqual(${expected});`],
      body => [`expect(${body}${path}).not.toBe(${expected});`],
      ...(value === null ? [(body: string) => [`expect(${body}${path}).not.toBeNull();`]] : []));
  }

  // A partial exact object may have one unsupported fixed-size array marker.
  // Preserve all deterministic field and exact-key checks and append only that guard.
  if (item.category === 'PARTIAL_CONVERSION' && text.startsWith('match response == {')) {
    const obj = literal(text.slice('match response == '.length));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    const missing = Object.entries(obj).filter(([, v]) => typeof v === 'string' && /^#\[\d{1,4}\]$/.test(v));
    if (missing.length !== 1) return;
    const [key, marker] = missing[0];
    if (!/^[a-zA-Z_]\w{0,31}$/.test(key) || restricted.test(key)) return;
    const count = Number(String(marker).slice(2, -1));
    for (const [name, v] of Object.entries(obj)) {
      if (name === key) continue;
      if (!/^[a-zA-Z_]\w*$/.test(name) || restricted.test(name)
        || !(safeLiteral(v) || (typeof v === 'string' && /^#(number|boolean|string|null|array|object)$/.test(v)))) return;
    }
    return plan(`match response.${key} == '#[${count}]'`,
      'Check Array.isArray(body.field) with expect(...).toBe(true), then expect(body.field).toHaveLength(size).',
      body => [`expect(Array.isArray(${body}.${key})).toBe(true);`, `expect(${body}.${key}).toHaveLength(${count});`]);
  }
}

function tree(file: ts.SourceFile) {
  // Allow quoted and unquoted literal keys in the same JSON object.
  return file.statements.map(statement => shape(statement)).join(';');
}

export function approve(plan: Plan, candidate: Candidate) {
  const { request } = plan;
  const mapping = candidate.assertionMappings[0];
  if (candidate.itemId !== request.itemId || candidate.stepId !== request.stepId
    || candidate.assertionIds.length !== 1 || candidate.assertionIds[0] !== request.assertionId
    || candidate.assertionMappings.length !== 1 || mapping.assertionId !== request.assertionId) return;
  if (candidate.fragment.length > 2048 || /\/[/*]|[\u0060\\]/.test(candidate.fragment)) return;
  const { file, results } = analyzeTypeScript(candidate.fragment, false);
  if (!results.syntaxValid || !file.statements.length || file.statements.length !== mapping.statements.length
    || !mapping.statements.every((n, i) => n === i + 1)) return;
  const proposed = tree(file);
  for (const render of plan.alternatives) {
    const allowed = ts.createSourceFile('allowed.ts', render('body').join('\n'), ts.ScriptTarget.ES2022, true);
    if (tree(allowed) === proposed) {
      // Emit trusted local syntax only, never concatenate model text into a spec.
      return (response:string)=>render(bodyRef(response)).map(line=>
        line.replace(/(\0response\d+\0)\.([a-zA-Z_]\w*)/g,'readField($1, ["$2"])'));
    }
  }
}
