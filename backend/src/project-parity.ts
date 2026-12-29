import ts from 'typescript';
import { assertionMappings, location, reviewAssertions, shape, type ConversionOrigin, type StepConversion } from '@qe-bridge/conversion-core';
import type { Candidate, FileResult } from './convert-project.js';
import type { ProjectResponse } from './project.js';
import { bound } from './archive.js';

type Details = NonNullable<FileResult['mappings']>;
export type Match = 'MATCHED'|'PARTIALLY_CONVERTED'|'MISSING'|'UNSUPPORTED';
export interface Reference {
  source?: string; sourceLine?: number; path?: string; line?: number; scenario?: string; scenarioId?: string;
  executionId?: string; stepId?: string; origin?: ConversionOrigin; context?: string;
}
export interface Finding extends Reference {
  category: string; reason: string; status: string;
}
export interface Occurrence extends Reference {
  status: Match; reason: string; generatedLines: number[]; edited: boolean; command?: string;
  skipped?:boolean; background?: boolean; assertionId?: string; assertionType?: string; examplesRowId?: string; order?: number;
}

export function tree(content: string) {
  return ts.createSourceFile('candidate.ts', content, ts.ScriptTarget.ES2022, true);
}
function bodies(file: ts.SourceFile, helper?: string) {
  const runs: { title: string; header: string; line: number; runner: string; statements: {
    key: string; line: number; end: number; call?: string; binding?: string;
  }[] }[] = [];
  const preamble: string[] = [];
  function add(title: string, header: string, runner: string, block: ts.Block, line: number) {
    const statements = block.statements.map(stmt => {
      const text = stmt.getText(file);
      const binding = ts.isVariableStatement(stmt) ? stmt.declarationList.declarations[0]?.name.getText(file) : undefined;
      return { key: shape(stmt), line: location(file,stmt.getStart(file)).line, end: location(file,stmt.end).line,
        call: /\b(?:invoke|load)\d+\(/.exec(text)?.[0], binding };
    });
    runs.push({ title, header, runner, statements, line });
  }
  for (const statement of file.statements) {
    if (helper && ts.isFunctionDeclaration(statement) && statement.name?.text === 'invoke' && statement.body) {
      add(helper, [statement.modifiers?.map(shape),statement.parameters.map(shape)].join('|'), 'invoke',
        statement.body, location(file, statement.getStart(file)).line);
      continue;
    }
    const suite = ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) ? statement.expression : undefined;
    const describe = suite?.arguments.at(-1);
    if (!suite || suite.expression.getText(file) !== 'test.describe' || !describe || !ts.isArrowFunction(describe)
      || !ts.isBlock(describe.body)) {
      preamble.push(shape(statement));
      continue;
    }
    preamble.push(suite.arguments.slice(0,-1).map(shape).join('|'));
    for (const stmt of describe.body.statements) {
      const call = ts.isExpressionStatement(stmt) && ts.isCallExpression(stmt.expression) ? stmt.expression : undefined;
      const fn = call?.arguments.at(-1), title = call?.arguments[0];
      if (!call || !title || !ts.isStringLiteralLike(title) || !fn || !ts.isArrowFunction(fn) || !ts.isBlock(fn.body)
        || !['test','test.skip','test.only'].includes(call.expression.getText(file))) {
        preamble.push(shape(stmt));
        continue;
      }
      add(title.text, [...call.arguments.slice(0,-1), ...fn.parameters, ...fn.modifiers ?? []].map(shape).join('|'),
        call.expression.getText(file), fn.body, location(file, call.getStart()).line);
    }
  }
  return { runs, preamble: JSON.stringify(preamble) };
}

function compare(source: string, path: string, baseline: string, content: string, mappings: Details,
  helper: boolean, findings: Finding[], duplicates: Finding[]) {
  const title = helper ? mappings.scenarios[0]?.title : undefined;
  const before = bodies(tree(baseline), title), file = tree(content), after = bodies(file,title);
  const review = reviewAssertions(mappings,baseline,file,title);
  const baselineLines=baseline.split('\n');
  const ref = { source,path };
  for (const [i,run] of after.runs.entries()) {
    const extra = !before.runs.some(r => r.title === run.title);
    const prior = !extra && after.runs.slice(0,i+1).filter(r => r.title === run.title).length >
      before.runs.filter(r => r.title === run.title).length;
    if (prior || extra) {
      const finding = { ...ref, line: run.line, category:'SCENARIO', reason: prior ? 'Duplicate scenario' : 'Unexpected execution',
        status: prior ? 'DEFINITE' : 'UNEXPECTED' };
      findings.push(finding);
      if (prior) duplicates.push(finding);
    }
  }
  for (const status of ['definite','potential'] as const) {
    for (const d of review.duplicates[status]) {
      // Multiple source steps may intentionally repeat the same assertion.
      if (new Set(d.stepIds).size > 1) continue;
      const scenario = mappings.scenarios.find(s => s.executionId === d.executionId);
      duplicates.push({ ...ref, category:'ASSERTION', status:status.toUpperCase(), reason:'Repeated assertion in one request stage',
        stepId:d.stepIds[0], executionId:d.executionId, scenario:scenario?.title, line:d.repeated.line });
    }
  }
  return mappings.scenarios.map(s => {
    const orig = before.runs.find(r => r.title === s.title);
    const actual = after.runs.find(r => r.title === s.title);
    const context = { ...ref, executionId:s.executionId, scenario:s.title, scenarioId:s.scenarioId, sourceLine:s.line,
      examplesRowId:s.examplesRowId, line:actual?.line };
    const changed = before.runs.filter(r=>r.title === s.title).length > 1 || before.preamble !== after.preamble || orig?.runner !== actual?.runner || orig?.header !== actual?.header;
    if (orig && actual && orig.runner !== actual.runner) findings.push({ ...context, category:'SKIP', status:'CHANGED',
      reason:'Skip marker or test runner changed' });
    const expected = orig?.statements ?? [], updated = actual?.statements ?? [];
    const used = new Set<number>();
    let cursor = -1;
    const matches = expected.map(stmt => {
      const index = updated.findIndex((v,j) => !used.has(j) && v.key === stmt.key);
      if (index < 0) return;
      const ordered = index > cursor;
      used.add(index);
      cursor = Math.max(cursor,index);
      return { ordered, line:updated[index].line };
    });
    updated.forEach((item,j) => {
      if (item.call && !used.has(j) && updated.some((other,k) => k !== j && item.call === other.call)) {
        duplicates.push({ ...context, category:'INVOCATION', status:updated.some((v,k)=>k!==j && v.key===item.key) ? 'DEFINITE' : 'POTENTIAL', reason:'Repeated helper invocation', line:item.line });
      }
    });
    const bodyChanged = expected.length !== updated.length || matches.some(m => !m?.ordered);
    const steps = mappings.steps.filter(step => step.executionId === s.executionId).map(step => {
      const check = review.assertions.find(a => a.stepId === step.stepId && a.executionId === s.executionId);
      const indexes = expected.flatMap((stmt,i) => step.generatedLines.some(line => line >= stmt.line && line <= stmt.end) ? [i] : []);
      const hits = indexes.flatMap(i => matches[i] ? [matches[i]!] : []);
      const lines = check ? check.generated.map(g => g.line) : hits.map(h => h.line);
      const same = indexes.length > 0 && hits.length === indexes.length && hits.every(h => h.ordered);
      const replacement = indexes.flatMap(i => updated.filter(u => expected[i].binding && u.binding === expected[i].binding));
      let status: Match = check?.classification ?? (step.status === 'CONVERTED' ? 'MATCHED'
        : step.status === 'PARTIALLY_CONVERTED' ? 'PARTIALLY_CONVERTED' : 'UNSUPPORTED');
      let reason = check?.reason ?? step.reason ?? 'Mapped statement structure preserved';
      // For a setup with no HTTP consumer the converter records an explicit
      // source annotation. Only an unchanged baseline can establish this case.
      const unused=actual && !changed && step.background && !check && content===baseline &&
        step.reason==='Background request setup unused in this non-HTTP scenario' &&
        step.generatedLines.length===1 && baselineLines[step.generatedLines[0]-1]?.trim()==='// '+step.reason+' L'+step.line;
      if(unused) lines.push(...step.generatedLines);
      else if (status !== 'UNSUPPORTED') {
        if (!actual || (!hits.length && !lines.length && !replacement.length)) {
          status = 'MISSING';
          reason = 'Mapped statement absent from expected execution';
        } else if (status === 'MATCHED' && (!same || changed)) {
          status = 'PARTIALLY_CONVERTED';
          reason = 'Statement, binding, scope or execution order changed';
        }
      }
      if (!lines.length && status !== 'MISSING') lines.push(...replacement.map(v => v.line));
      const row: Occurrence = { ...context, sourceLine:step.line, stepId:step.stepId, command:step.command, order:step.order,
        background:step.background, line:lines[0], generatedLines:lines, status, reason, edited:content !== baseline,
        assertionId:check?.assertionId, assertionType:check?.type };
      return row;
    });
    // A changed request, fixture or earlier binding invalidates downstream assertion context.
    let uncertain = changed;
    const inserted = updated.find((u,j)=> !used.has(j) && (u.call || u.binding));
    for (const step of steps) {
      if (inserted && step.line && inserted.line < step.line) uncertain = true;
      if (!step.assertionId && step.status !== 'MATCHED') uncertain = true;
      if (step.assertionId && uncertain && step.status === 'MATCHED') {
        step.status = 'PARTIALLY_CONVERTED';
        step.reason = 'Earlier request, dependency or execution context changed';
      }
    }
    const status: Match = !actual ? 'MISSING' : changed || bodyChanged || steps.some(t => t.status !== 'MATCHED')
      ? 'PARTIALLY_CONVERTED' : 'MATCHED';
    return { scenario: { ...context, status, skipped:actual?.runner==='test.skip', edited:content !== baseline, generatedLines:actual ? [actual.line] : [],
      reason: !actual ? 'Missing scenario execution' : status === 'MATCHED' ? 'Execution matched' : 'Execution structure changed or incomplete' } as Occurrence,
      steps };
  });
}

type Inventory = ProjectResponse['project'];
function blocked(file: Inventory['files'][number], reason: string) {
  const feature = file.feature;
  if (!feature) return [];
  let total = 0;
  return feature.scenarios.flatMap(s => {
    const rows = s.kind === 'outline' ? s.examples.flatMap(e => e.rows.map(r => r.examplesRowId)) : [undefined];
    bound(total += rows.length * (1 + s.steps.length + (feature.background?.steps.length ?? 0)), 7000);
    return rows.map(row => {
      const base = { source:file.path, executionId:row ?? s.scenarioId, scenario:s.name, scenarioId:s.scenarioId, examplesRowId:row,
        status:'UNSUPPORTED' as const, reason, edited:false, generatedLines:[] };
      const steps: StepConversion[] = [...(feature.background?.steps ?? []),...s.steps].map((step,i) => ({
        ...step, filename:file.path, featureId:feature.featureId, scenarioId:s.scenarioId, executionId:base.executionId,
        background:i < (feature.background?.steps.length ?? 0), order:i + 1, resolvedText:step.text,
        status:'UNSUPPORTED', generatedLines:[],
      }));
      const checks = assertionMappings(steps);
      return { scenario:{ ...base,sourceLine:s.line } as Occurrence, steps:steps.map(step => {
        const check = checks.find(a => a.stepId === step.stepId);
        return { ...base,sourceLine:step.line, stepId:step.stepId, order:step.order, background:step.background,
          command:step.command, origin:'UNRESOLVED', assertionId:check?.assertionId, assertionType:check?.type } as Occurrence;
      }) };
    });
  });
}

export function parity(candidate: Candidate, inventory: Inventory, files: Map<string,string>, changed: Set<string>,
  findings: Finding[], duplicates: Finding[]) {
  const graph = inventory.dependencies!.graph;
  const runs = new Map<string,ReturnType<typeof compare>>();
  const helpers = new Set<string>();
  let unknown = inventory.summary.parsingFailures > 0;
  let budget = 0;
  const bySource = new Map(inventory.files.map(f => [f.path,f]));
  const baseline = new Map(candidate.files.map(f => [f.path,f]));
  const scenarios: Occurrence[] = [], steps: Occurrence[] = [];
  const results = new Map(candidate.results.map(r => [r.source,r]));
  function register(source: string, output: string, details: Details, origins?: FileResult['origins']) {
    const original = baseline.get(output)!;
    const helper = original.kind !== 'TEST';
    if (helper) helpers.add(output);
    const entry = compare(source,output,original.content,files.get(output) ?? '',details,helper,findings,duplicates);
    const broken = original.dependencies.some(dep => {
      const target = baseline.get(dep);
      return !files.has(dep) || (changed.has(dep) && (!helpers.has(dep) || target?.kind === 'DATA'))
        || target?.dependencies.some(p => !files.has(p) || changed.has(p));
    });
    for (const run of entry) {
      run.scenario.origin = origins?.some(o => o.executionId === run.scenario.executionId && o.origin === 'AI_ASSISTED')
        ? 'AI_ASSISTED' : 'DETERMINISTIC';
      for (const step of run.steps) {
        step.origin = origins?.find(o => o.stepId === step.stepId && o.executionId === step.executionId)?.origin
          ?? (step.status === 'UNSUPPORTED' ? 'UNRESOLVED' : 'DETERMINISTIC');
        if (broken && step.status === 'MATCHED') {
          step.status = 'PARTIALLY_CONVERTED';
          step.reason = 'Changed or missing imported dependency';
        }
      }
    }
    runs.set(output,entry);
  }
  for (const r of candidate.results) {
    if (r.output && r.mappings) register(r.source,r.output,r.mappings,r.origins);
    else {
      const file = bySource.get(r.source)!;
      const entry = blocked(file,r.reason ?? r.status);
      bound(budget += entry.reduce((total,e)=>total+1+e.steps.length,0),7000);
      if (file.feature?.scenarios.some(s=>s.kind==='outline' && !s.examples.some(e=>e.rows.length))) unknown = true;
      runs.set(r.source,entry);
    }
  }
  for (const item of candidate.taggedHelpers) register(item.source,item.output,item.mappings);
  const visited = new Set<string>();
  const once = new Set<string>();
  const iterations=new Map<string,number>();
  for(const d of candidate.dependencies){
    if(!d.iteration) continue;
    const read=candidate.dependencies.find(x=>x.source===d.source && x.stepId===d.iteration?.dataStepId && x.operation==='READ');
    const data=read?.target && bySource.get(read.target);
    if(!data || !data.source || !data.path.endsWith('.json') || read?.status!=='MAPPED') continue;
    // Count only bounded static JSON inputs. Actual runtime calls remain unverified.
    try {
      const rows:unknown=JSON.parse(data.source);
      if(Array.isArray(rows) && rows.length>0 && rows.length<=128) iterations.set(d.id,rows.length);
    } catch { /* invalid data cannot establish an execution count */ }
  }
  function expand(key: string, context: string, inherited: Match, depth: number) {
    bound(depth, 32);
    visited.add(key);
    for (const run of runs.get(key) ?? []) {
      bound(scenarios.length + 1, 2000);
      const scenario = { ...run.scenario, context };
      scenarios.push(scenario);
      let dependencyChanged = false;
      for (const original of run.steps) {
        bound(steps.length + 1, 5000);
        const step = { ...original, context };
        if (dependencyChanged && step.status === 'MATCHED') {
          step.status = 'PARTIALLY_CONVERTED';
          step.reason = 'Earlier helper or data dependency changed';
        }
        steps.push(step);
        const invocations = candidate.dependencies.filter(d => d.source === step.source && (d.iteration?.mapStepId??d.stepId) === step.stepId);
        for (const d of invocations) {
          if (d.status !== 'MAPPED' || !d.generated) continue;
          const target = d.generated;
          if(d.iteration && !iterations.has(d.id)) unknown=true;
          const invocation = step.status;
          if (changed.has(target) && step.status === 'MATCHED') {
            step.status = 'PARTIALLY_CONVERTED';
            step.reason = 'Helper implementation changed';
          }
          if (step.status !== 'MATCHED') dependencyChanged = true;
          if (!helpers.has(target)) continue;
          if (d.operation === 'CALL_ONCE') {
            if (once.has(d.id)) continue;
            once.add(d.id);
          }
          // Compare each helper's implementation separately from the caller's invocation.
          const parent = inherited === 'MATCHED' ? invocation : inherited;
          const count=iterations.get(d.id)??1;
          for(let index=0;index<count;index++)
            expand(target, context + '/' + step.executionId + '/' + d.id+(d.iteration?'/row/'+index:''), parent, depth + 1);
        }
        if (inherited !== 'MATCHED' && step.status === 'MATCHED') {
          step.status = inherited === 'MISSING' ? 'MISSING' : 'PARTIALLY_CONVERTED';
          step.reason = 'Required invocation absent or changed';
        }
        if (step.status !== 'MATCHED' && scenario.status === 'MATCHED') scenario.status = 'PARTIALLY_CONVERTED';
      }
      if (inherited !== 'MATCHED') scenario.status = inherited;
    }
  }
  for (const [source,r] of results) {
    if (!bySource.get(source)?.feature) unknown = true;
    if (r.output && helpers.has(r.output)) continue;
    expand(r.output ?? source,source,'MATCHED',0);
  }
  for (const key of helpers) if (!visited.has(key)) expand(key,key,'MISSING',0);
  for (const row of scenarios) if (row.status !== 'MATCHED') findings.push({ ...row, category:'SCENARIO' });
  for (const row of steps) if (row.status !== 'MATCHED') findings.push({ ...row,
    category:row.assertionId ? 'ASSERTION' : row.background ? 'BACKGROUND' : row.command === 'method' ? 'REQUEST' : 'STEP' });
  const dependencies = candidate.dependencies.map(d => {
    const calls = steps.filter(s => s.source === d.source && s.stepId === (d.iteration?.mapStepId??d.stepId));
    const definitionOK=!d.iteration || steps.some(s=>s.source===d.source && s.stepId===d.stepId && s.status==='MATCHED');
    const valid = definitionOK && d.status === 'MAPPED' && d.generated && files.has(d.generated) && !changed.has(d.generated)
      && calls.length && calls.every(c => c.status === 'MATCHED');
    const edge = graph.edges.find(e => e.id === d.id)!;
    if (edge.status === 'DYNAMIC_UNRESOLVED' && d.operation.includes('CALL')) unknown = true;
    const status: Match = valid ? 'MATCHED' : d.status !== 'MAPPED' ? 'UNSUPPORTED'
      : !d.generated || !files.has(d.generated) || calls.some(c => c.status === 'MISSING') ? 'MISSING' : 'PARTIALLY_CONVERTED';
    const reason = valid ? 'Target and invocation matched' : d.reason ?? 'Missing or changed target, argument, invocation or return mapping';
    const row = { ...d, sourceLine:d.line, originalStatus:d.resolution, circular:edge.circular,
      mapping:d.status, status, reason, path:calls[0]?.path, line:calls[0]?.line, occurrences:calls.length*(iterations.get(d.id)??1) };
    if (!valid) findings.push({ ...row, category:'DEPENDENCY' });
    if (d.operation === 'CALL_ONCE' || d.operation === 'CALL_SINGLE') findings.push({ ...row,
      category:'LIFECYCLE', status:'REVIEW_REQUIRED',reason:'Cache lifetime and reuse require manual verification' });
    return row;
  });
  return { scenarios,steps,assertions:steps.filter(s => s.assertionId),dependencies,unknown };
}
