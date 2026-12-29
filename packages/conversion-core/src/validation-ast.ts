import ts from 'typescript';
import { location, type GeneratedLocation } from './compiler.js';
import type { Conversion } from './converter.js';
import { assertionMappings, type StepConversion } from './tracking.js';

interface Check extends GeneratedLocation {
  key: string;
  subject: string;
  stage: number;
  owner?: StepConversion;
}

interface TestBody {
  title: string;
  checks: Check[];
  requests: GeneratedLocation[];
  runner: string;
  stageSetup: string[];
  bindings: { name: string; line: number }[];
}

export interface AssertionReview {
  assertionId: string;
  type: string;
  stepId: string;
  executionId: string;
  scenarioId: string;
  examplesRowId?: string;
  sourceLine: number;
  classification: 'MATCHED' | 'PARTIALLY_CONVERTED' | 'MISSING' | 'UNSUPPORTED';
  reason: string;
  generated: GeneratedLocation[];
  semanticVerification: 'UNVERIFIED';
}

export interface DuplicateFinding {
  executionId?: string;
  examplesRowId?: string;
  stage: number;
  original: GeneratedLocation;
  repeated: GeneratedLocation;
  stepIds: string[];
}

function position({ line, column }: GeneratedLocation): GeneratedLocation {
  return { line, column };
}

// Compare syntax trees without trivia, redundant parentheses or quote style.
// A loop predicate, conditional guard and containing object are part of a check.
export function shape(node: ts.Node): string {
  if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))) {
    return node.kind + JSON.stringify(node.name.text) + ':' + shape(node.initializer);
  }
  if (ts.isParenthesizedExpression(node)) return shape(node.expression);
  if (ts.isStringLiteralLike(node) || ts.isIdentifier(node) || ts.isNumericLiteral(node)) {
    return node.kind + JSON.stringify(node.text);
  }
  const children: string[] = [];
  if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) children.push(String(node.operator));
  node.forEachChild(child => { children.push(shape(child)); });
  return node.kind + '(' + children.join(',') + ')';
}

function checkTarget(call: ts.CallExpression) {
  if (ts.isIdentifier(call.expression) && call.expression.text === 'expectContains') return call.arguments[0];
  if (!ts.isPropertyAccessExpression(call.expression)) return;
  let base = call.expression.expression;
  while (ts.isPropertyAccessExpression(base)) base = base.expression;
  if (ts.isCallExpression(base) && ts.isIdentifier(base.expression) && base.expression.text === 'expect') {
    return base.arguments[0];
  }
}

function tests(file: ts.SourceFile, helperTitle?: string): TestBody[] {
  const bodies: TestBody[] = [];
  function visit(node: ts.Node) {
    const helper = helperTitle !== undefined && ts.isFunctionDeclaration(node) && node.name?.text === 'invoke' && node.body;
    if (helper) {
      record(helperTitle!, [], 'invoke', helper);
      return;
    }
    if (ts.isCallExpression(node) && ['test', 'test.skip', 'test.only'].includes(node.expression.getText(file))) {
      const title = node.arguments[0];
      const callback = node.arguments.at(-1);
      if (!title || !ts.isStringLiteralLike(title) || !callback ||
        !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) return;
      record(title.text, node.arguments.slice(1,-1).map(shape), node.expression.getText(file), callback.body);
      return;
    }
    node.forEachChild(visit);
  }
  function record(name: string, stageSetup: string[], runner: string, block: ts.ConciseBody) {
      const body: TestBody = {
        title: name, checks: [], requests: [], runner, stageSetup, bindings: [],
      };
      if (ts.isBlock(block)) {
        for (const stmt of block.statements) {
          // Request settings include assignments, searchParams.set and standalone
          // awaited methods as well as variable declarations.
          if (ts.isExpressionStatement(stmt)) {
            const expr = ts.isAwaitExpression(stmt.expression) ? stmt.expression.expression : stmt.expression;
            if (ts.isCallExpression(expr) && (checkTarget(expr)
              || expr.expression.getText(file) === 'checkContainedObject')) continue;
            body.stageSetup.push(shape(stmt));
          }
          if (ts.isVariableStatement(stmt)) {
            body.stageSetup.push(shape(stmt));
            for (const decl of stmt.declarationList.declarations) {
              body.bindings.push({ name: decl.name.getText(file), line: location(file, decl.getStart(file)).line });
            }
          }
        }
      }
      function walk(child: ts.Node, context: string) {
        if (ts.isForOfStatement(child)) context += 'each' + shape(child.expression);
        if (ts.isIfStatement(child)) context += 'if' + shape(child.expression);
        if (ts.isCallExpression(child)) {
          const start = location(file, child.getStart(file));
          if (ts.isPropertyAccessExpression(child.expression)
            && ['request','client(request)'].includes(child.expression.expression.getText(file))) body.requests.push(start);
          if (child.expression.getText(file) === 'checkContainedObject' && child.arguments.length) {
            context += 'object' + shape(child.arguments[0]);
          }
          const target = checkTarget(child);
          if (target) {
            const stage = body.requests.length;
            const prefix = stage + ':' + context;
            body.checks.push({ ...start, stage, key: prefix + shape(child), subject: prefix + shape(target) });
            return;
          }
        }
        child.forEachChild(n => walk(n, context));
      }
      walk(block, '');
      bodies.push(body);
  }
  visit(file);
  return bodies;
}

export function reviewAssertions(conversion: Pick<Conversion, 'steps'|'scenarios'|'assertions'>, original: string, current: ts.SourceFile, helperTitle?: string) {
  const source = ts.createSourceFile('original.ts', original, ts.ScriptTarget.ES2022, true);
  const baseline = tests(source, helperTitle);
  const updated = tests(current, helperTitle);
  const assertions: AssertionReview[] = [];
  const definite: DuplicateFinding[] = [];
  const potential: DuplicateFinding[] = [];
  const owners = new Map<number, StepConversion>();
  const changedContexts = new Set<string>();
  function preamble(file: ts.SourceFile) {
    return file.statements.map(stmt => {
      if (ts.isExpressionStatement(stmt) && ts.isCallExpression(stmt.expression)
        && stmt.expression.expression.getText(file).startsWith('test.describe')) {
        return shape(stmt.expression.expression);
      }
      return shape(stmt);
    });
  }
  const changedSuite = JSON.stringify(preamble(source)) !== JSON.stringify(preamble(current))
    || JSON.stringify(baseline.map(t => t.title)) !== JSON.stringify(updated.map(t => t.title));
  const matched = new Set<Check>();
  const references = new Map<StepConversion, Check[]>();
  const expectedCounts = new Map<StepConversion, number>();

  for (const scenario of conversion.scenarios) {
    const before = baseline.find(t => t.title === scenario.title);
    const after = updated.find(t => t.title === scenario.title);
    const steps = conversion.steps.filter(s => s.executionId === scenario.executionId);
    if (changedSuite || !before || !after || before.runner !== after.runner
      || before.stageSetup.join(';') !== after.stageSetup.join(';') || before.requests.length !== after.requests.length) {
      changedContexts.add(scenario.executionId);
    }
    if (!before || !after) continue;
    for (const binding of after.bindings) {
      const prev = before.bindings.find(b => b.name === binding.name);
      const src = prev && steps.find(s => s.generatedLines.includes(prev.line));
      if (src) owners.set(binding.line, src);
    }
    const requests = steps.filter(s => s.command === 'method' && s.generatedLines.length);
    after.requests.forEach((r, i) => { if (requests[i]) owners.set(r.line, requests[i]); });
    const pairs = before.checks.map(check => {
      const step = steps.find(s => s.generatedLines.includes(check.line));
      if (step) expectedCounts.set(step, (expectedCounts.get(step) ?? 0) + 1);
      return { check, step, found: false };
    });
    // Reserve exact matches first so a changed assertion cannot consume a
    // later valid assertion on the same response property.
    for (const exact of [true, false]) {
      for (const pair of pairs) {
        const { step, check } = pair;
        if (!step || pair.found) continue;
        const found = after.checks.find(c => !c.owner &&
          (exact ? c.key === check.key : c.subject === check.subject));
        if (!found) continue;
        pair.found = true;
        found.owner = step;
        owners.set(found.line, step);
        if (exact) matched.add(found);
        const list = references.get(step) ?? [];
        list.push(found);
        references.set(step, list);
      }
    }
    const order = after.checks.flatMap(c => c.owner ? [c.owner.order] : []);
    if (order.some((value, i) => i > 0 && value < order[i - 1])) changedContexts.add(scenario.executionId);
  }

  // Rebuild the denominator from executable source records, independent of
  // whether a generated assertion or a serialized assertion mapping survived.
  for (const originalAssertion of assertionMappings(conversion.steps)) {
    const mapping = conversion.assertions.find(a => a.stepId === originalAssertion.stepId
      && a.executionId === originalAssertion.executionId) ?? originalAssertion;
    const step = conversion.steps.find(s => s.stepId === mapping.stepId && s.executionId === mapping.executionId);
    if (!step) continue;
    const refs = references.get(step) ?? [];
    let classification: AssertionReview['classification'] = 'MATCHED';
    let reason = 'All mapped assertion structures were located in this execution and request stage';
    if (mapping.status === 'UNSUPPORTED' || mapping.status === 'FAILED') {
      classification = 'UNSUPPORTED';
      reason = step.status==='FAILED' && step.reason ? step.reason : 'The deterministic converter could not translate this assertion';
    } else if (!refs.length) {
      classification = 'MISSING';
      reason = 'No corresponding generated check was located in this execution';
    } else if (mapping.status !== 'CONVERTED' || refs.length !== expectedCounts.get(step) || refs.some(c => !matched.has(c))) {
      classification = 'PARTIALLY_CONVERTED';
      reason = 'The source mapping is partial or at least one mapped check changed or disappeared';
    }
    assertions.push({
      assertionId: mapping.assertionId, type: mapping.type, stepId: step.stepId, scenarioId: step.scenarioId,
      executionId: step.executionId, examplesRowId: step.examplesRowId, sourceLine: step.line,
      generated: refs.map(position), classification, reason, semanticVerification: 'UNVERIFIED',
    });
  }

  for (const body of updated) {
    const scenario = conversion.scenarios.find(s => s.title === body.title);
    const seen = new Map<string, Check>();
    for (const check of body.checks) {
      const prior = seen.get(check.key);
      if (!prior) { seen.set(check.key, check); continue; }
      const distinct = prior.owner && check.owner && prior.owner.stepId !== check.owner.stepId;
      const bucket = distinct || (!prior.owner && !check.owner) ? potential : definite;
      bucket.push({
        executionId: scenario?.executionId, examplesRowId: scenario?.examplesRowId, stage: check.stage,
        original: position(prior), repeated: position(check),
        stepIds: [...new Set([prior.owner, check.owner].flatMap(s => s ? [s.stepId] : []))],
      });
    }
  }
  return { assertions, duplicates: { definite, potential }, owners, changedContexts };
}
