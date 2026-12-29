import type { Feature, Scenario, Step, Examples, Row } from './model.js';

export type ConversionStatus = 'CONVERTED' | 'PARTIALLY_CONVERTED' | 'UNSUPPORTED' | 'FAILED';

export interface ScenarioConversion {
  featureId: string;
  scenarioId: string;
  executionId: string;
  filename: string;
  line: number;
  title: string;
  tags: string[];
  examplesLine?: number;
  examplesName?: string;
  examplesHeader?: Row;
  examplesRowId?: string;
  examplesRow?: Row;
  contextIssue?: 'EXAMPLES' | 'EXECUTION_TAG';
  status: ConversionStatus;
  reason?: string;
}

export interface StepConversion extends Step {
  stepId: string;
  featureId: string;
  scenarioId: string;
  executionId: string;
  examplesRowId?: string;
  filename: string;
  background: boolean;
  order: number;
  resolvedText: string;
  resolvedDocString?: string;
  blockedByLine?: number;
  contextIssue?: 'MISSING_METHOD' | 'NO_SCENARIO';
  status: ConversionStatus;
  generatedLines: number[];
  reason?: string;
}

export interface AssertionMapping {
  assertionId: string;
  stepId: string;
  executionId: string;
  examplesRowId?: string;
  type: string;
  expected: string;
  line: number;
  generatedLines: number[];
  status: ConversionStatus;
  reason?: string;
}

export function assertionMappings(steps: StepConversion[]): AssertionMapping[] {
  return steps.flatMap(step => {
    const parts = /^(status|assert|match|eval\s+karate\.assert|karate\.assert)\b(.*)$/.exec(step.text);
    if (!parts) return [];
    const expected = [step.resolvedText.slice(parts[1].length).trim(), step.resolvedDocString]
      .filter(Boolean).join('\n');
    const type = parts[1] !== 'match' ? parts[1]
      : expected.startsWith('each ') ? 'match each'
      : /\scontains\s/.test(expected) ? 'match contains' : 'match';
    return [{
      assertionId: step.stepId + ':assertion', stepId: step.stepId, executionId: step.executionId,
      examplesRowId: step.examplesRowId, type, expected, line: step.line,
      generatedLines: [...step.generatedLines], status: step.status, reason: step.reason,
    }];
  });
}

function sourceIds(feature: Feature, filename: string) {
  const featureId = `${filename}:feature:${feature.line}`;
  const scenario = (line: number) => `${featureId}:scenario:${line}`;
  return {
    featureId, scenario,
    step: (line: number) => `${featureId}:step:${line}`,
    row: (scenarioLine: number, line: number) => `${scenario(scenarioLine)}:row:${line}`,
  };
}

// Index the unexpanded parse tree with the same identities used by conversion.
export function identifyFeature(feature: Feature, filename: string) {
  const ids = sourceIds(feature, filename);
  const step = (s: Step) => ({ ...s, stepId: ids.step(s.line) });
  return {
    ...feature, featureId: ids.featureId,
    background: feature.background && { ...feature.background, steps: feature.background.steps.map(step) },
    scenarios: feature.scenarios.map(s => ({
      ...s, scenarioId: ids.scenario(s.line), steps: s.steps.map(step),
      examples: s.examples.map(e => ({
        ...e, rows: e.rows.map(row => ({ ...row, examplesRowId: ids.row(s.line, row.line) })),
      })),
    })),
  };
}

export function execution(feature: Feature, scenario: Scenario, filename: string,
  examples?: Examples, row?: Row): { detail: ScenarioConversion; steps: StepConversion[] } {
  const ids = sourceIds(feature, filename);
  const { featureId } = ids;
  const scenarioId = ids.scenario(scenario.line);
  const examplesRowId = row && ids.row(scenario.line, row.line);
  const executionId = examplesRowId ?? (examples ? `${scenarioId}:examples:${examples.line}` : scenarioId);
  const values = new Map<string, string>();
  let reason: string | undefined;
  if (scenario.kind === 'outline' || examples) {
    const columns = examples?.header?.cells ?? [];
    const keys=columns.map(k=>k.replace(/!$/,''));
    if(row && columns.some((k,i)=>k.endsWith('!') && !/^(?:0|[1-9]\d{0,8}|true|false)$/.test(row.cells[i]))) reason='Unsupported typed Examples expression';
    if (scenario.kind !== 'outline' || !row || !keys.length || row.cells.length !== keys.length
      || keys.some(k => !/^[a-zA-Z_]\w*$/.test(k)) || new Set(keys).size !== keys.length) {
      reason = 'Expected static Examples rows with unique, plain column names';
    } else {
      keys.forEach((key, i) => values.set(key, row.cells[i]));
    }
  }
  const resolve = (text: string) => text.replace(/<([\w.-]+)>/g, (token, key) => values.get(key) ?? token);
  const tags = [...feature.tags, ...scenario.tags, ...(examples?.tags ?? [])].map(t => t.name);
  let title = resolve(scenario.name) || `Scenario at line ${scenario.line}`;
  if(row && !reason && !/<[\w.-]+>/.test(scenario.name)){
    const labels=[...values].flatMap(([key,value])=>{
      if(/^id$/i.test(key) && /^\d{1,6}$/.test(value)) return [key+' '+value];
      if(/^(?:name|username|label|testCase)$/i.test(key) && /^[A-Za-z][A-Za-z -]{0,31}$/.test(value)
        && !/token|bearer|password|secret|basic|credential/i.test(value)) return [value];
      return [];
    });
    if(labels.length) title+=' - '+labels.slice(0,2).join(' - ');
  }
  if (scenario.kind === 'outline' && /<[\w.-]+>/.test(title)) reason = 'Unresolved outline title';
  const detail: ScenarioConversion = {
    featureId, scenarioId, filename, executionId, examplesRowId, examplesLine: examples?.line,
    examplesHeader: examples?.header, examplesName: examples?.name,
    examplesRow: row, title, tags, line: scenario.line, status: 'CONVERTED', reason,
  };
  const background = feature.background?.steps ?? [];
  const declared=new Set<string>();
  function resolveStep(step:Step,index:number) {
    const name=/^def\s+(\w+)/.exec(step.text)?.[1];
    if(name) declared.add(name);
    if(index<background.length) return step.text;
    const remove=/^(eval delete \w+\.\w+)\[(\w+)\]$/.exec(step.text);
    if(remove && !declared.has(remove[2]) && values.has(remove[2])) return remove[1]+'['+JSON.stringify(values.get(remove[2]))+']';
    const status=/^match responseStatus == (\w+)$/.exec(step.text);
    if(status && !declared.has(status[1]) && examples?.header?.cells.includes(status[1]+'!') && values.has(status[1]))
      return 'match responseStatus == '+values.get(status[1]);
    const headers=/^headers\s+(\w+)$/.exec(step.text);
    if(headers && !declared.has(headers[1]) && values.has(headers[1]))
      return 'headers '+values.get(headers[1]);
    return resolve(step.text);
  }
  const steps = [...background, ...scenario.steps].map((step, index): StepConversion => ({
    ...step, featureId, scenarioId, executionId, examplesRowId, filename,
    stepId: ids.step(step.line), background: index < background.length,
    order: index + 1, resolvedText: resolveStep(step,index),
    resolvedDocString: step.docString && (index < background.length ? step.docString.content : resolve(step.docString.content)),
    status: 'CONVERTED', generatedLines: [],
  }));
  return { detail, steps };
}
