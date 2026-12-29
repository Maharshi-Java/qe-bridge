import { AstBuilder, dialects, Errors, GherkinClassicTokenMatcher, Parser } from '@cucumber/gherkin';
import { IdGenerator } from '@cucumber/messages';
import type * as Ast from '@cucumber/messages';
import { commands } from './model.js';
import type { Feature, ParseError, ParseResult, Row, Step, Tag, UnsupportedStep } from './model.js';

function tags(items: readonly Ast.Tag[]): Tag[] {
  return items.map(({ name, location }) => ({ name, line: location.line }));
}

function row(item: Ast.TableRow): Row {
  return { line: item.location.line, cells: item.cells.map(cell => cell.value) };
}

function analyze(step: Ast.Step, warnings: UnsupportedStep[]): Step {
  const { text, location: { line }, docString, dataTable } = step;
  const command = commands.find(name =>
    (text === name && (docString || dataTable)) || (text.startsWith(name) && /\s/.test(text.charAt(name.length)))
  ) ?? 'unknown';
  if (command === 'unknown') warnings.push({ code: 'UNSUPPORTED_STEP', line, text });

  const result: Step = { line, keyword: step.keyword.trim(), text, command };
  if (docString) {
    result.docString = {
      line: docString.location.line, content: docString.content, mediaType: docString.mediaType,
    };
  }
  if (dataTable) result.table = dataTable.rows.map(row);
  return result;
}

function syntaxError(error: Error): ParseError {
  const location = error instanceof Errors.GherkinException ? error.location : undefined;
  return {
    code: 'INVALID_SYNTAX', message: error.message,
    line: location?.line ?? 1, column: location?.column ?? 1,
  };
}

export function parseKarate(source: string): ParseResult {
  if (!source.trim()) {
    return { ok: false, errors: [
      { code: 'EMPTY_INPUT', message: 'Expected Karate source.', line: 1, column: 1 },
    ] };
  }
  const parser = new Parser(new AstBuilder(IdGenerator.incrementing()), new GherkinClassicTokenMatcher());
  let ast: Ast.Feature | undefined;
  try {
    // Join a split helper call without shifting subsequent source lines.
    const lines=source.split(/\r?\n/);
    let delimiter='';
    for(let i=0;i<lines.length-1;i++){
      const marker=/^\s*("""|\x60\x60\x60)/.exec(lines[i])?.[1];
      if(marker) delimiter=delimiter===marker?'':delimiter||marker;
      if(!delimiter && /^\s*(?:\*|Given|When|Then|And|But)\s+def\s+\w+\s*=\s*$/.test(lines[i])
        && /^\s*call(?:once)?\s+read\(/.test(lines[i+1])){
        lines[i]+=' '+lines[i+1].trim();
        lines[++i]='';
      }
    }
    ast = parser.parse(lines.join('\n')).feature;
  } catch (error) {
    if (!(error instanceof Errors.GherkinException)) throw error;
    return { ok: false, errors: (error.errors ?? [error]).map(syntaxError) };
  }
  if (!ast) {
    return { ok: false, errors: [
      { code: 'MISSING_FEATURE', message: 'Expected a Feature heading.', line: 1, column: 1 },
    ] };
  }

  const warnings: UnsupportedStep[] = [];
  const feature: Feature = {
    name: ast.name, line: ast.location.line, description: ast.description,
    tags: tags(ast.tags), scenarios: [],
  };
  for (const { background, scenario, rule } of ast.children) {
    if (rule) {
      return { ok: false, errors: [{
        code: 'UNSUPPORTED_RULE', message: 'Rule sections are unsupported.',
        line: rule.location.line, column: rule.location.column ?? 1,
      }] };
    }
    const section = background ?? scenario;
    if (!section) continue;
    const block = {
      name: section.name, line: section.location.line, description: section.description,
      steps: section.steps.map(step => analyze(step, warnings)),
    };
    if (scenario) {
      feature.scenarios.push({
        ...block,
        kind: dialects[ast.language].scenarioOutline.includes(scenario.keyword) ? 'outline' : 'scenario',
        tags: tags(scenario.tags),
        examples: scenario.examples.map(example => ({
          name: example.name, line: example.location.line, tags: tags(example.tags),
          header: example.tableHeader && row(example.tableHeader),
          rows: example.tableBody.map(row),
        })),
      });
    } else {
      feature.background = block;
    }
  }
  return { ok: true, feature, warnings };
}
