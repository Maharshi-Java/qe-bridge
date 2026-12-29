import { analyzeTypeScript, type GeneratedLocation } from './compiler.js';
import { validationInput, type Conversion } from './converter.js';
import { scanSecrets } from './security.js';
import type { ConversionStatus, StepConversion } from './tracking.js';
import { reviewAssertions } from './validation-ast.js';

export interface ValidationOptions {
  /** Supply replacement text without changing the original line mappings. */
  code?: string;
  originalCode?: string;
  source?: string;
  typeCheck?: boolean;
  secretPatterns?: readonly RegExp[];
}

export interface UnresolvedItem {
  id: string;
  stepId?: string;
  assertionId?: string;
  assertionType?: string;
  filename: string;
  sourceLine?: number;
  blockedByLine?: number;
  command?: StepConversion['command'];
  scenarioId?: string;
  executionId?: string;
  examplesRowId?: string;
  category: 'UNSUPPORTED_STEP' | 'UNSUPPORTED_ASSERTION' | 'MISSING_ASSERTION'
    | 'PARTIAL_CONVERSION' | 'INVALID_GENERATED_CODE' | 'CONTEXT_REQUIRED' | 'DUPLICATE_ASSERTION';
  conversionStatus: ConversionStatus;
  originalSyntax?: string;
  resolvedSyntax?: string;
  examplesLine?: number;
  generated: GeneratedLocation[];
  requiredBehavior: string;
  reason: string;
  aiEligible: boolean;
  eligibilityReason: string;
  contextRequirements: string[];
}

export function validateConversion(conversion: Conversion, options: ValidationOptions = {}) {
  const snapshot = validationInput.get(conversion.steps);
  const source = options.source ?? snapshot?.source;
  const baseline = options.originalCode ?? snapshot?.code ?? conversion.code;
  const code = options.code ?? conversion.code;
  const patterns = options.secretPatterns;
  const { file, results: typescript } = analyzeTypeScript(code, options.typeCheck !== false);
  const { assertions, duplicates, owners, changedContexts } = reviewAssertions(conversion, baseline, file);
  const { steps, scenarios } = conversion;
  const filename = scenarios[0]?.filename ?? steps[0]?.filename ?? '<memory>';
  const identityFindings = scanSecrets(filename, 'MAPPING', patterns);
  const securityFindings = [
    ...identityFindings,
    ...scanSecrets(source ?? steps.map(s => [s.text, s.resolvedText, s.docString?.content,
      s.resolvedDocString, s.table?.map(row => row.cells.join(' ')).join('\n')].join('\n')).join('\n'),
    source === undefined ? 'MAPPING' : 'INPUT', patterns),
    ...scanSecrets(code, 'OUTPUT', patterns),
    ...(code === baseline ? [] : scanSecrets(baseline, 'BASELINE', patterns)),
  ];
  const sensitive = securityFindings.length > 0;
  const unresolvedItems: UnresolvedItem[] = [];
  const occurrences = new Map<string, number>();
  const sameCode = baseline === code;
  const syntax = (s: StepConversion) => [
    s.keyword + ' ' + s.text, s.docString?.content, ...s.table?.map(r => '| ' + r.cells.join(' | ') + ' |') ?? [],
  ].filter(Boolean).join('\n');

  function item(category: UnresolvedItem['category'], reason: string, behavior: string,
    step?: StepConversion, generated: GeneratedLocation[] = [], extra = '', executionId = step?.executionId) {
    const scenario = scenarios.find(s => s.executionId === executionId);
    const assertion = step && assertions.find(a => a.executionId === executionId && a.stepId === step.stepId);
    const context = ['original syntax', 'scenario', 'preceding definitions'];
    if (scenario?.examplesRowId) context.push('Examples row');
    if (assertion) context.push('assertion mapping', 'request stage');
    if (category === 'INVALID_GENERATED_CODE') context.push('compiler diagnostic', 'generated location');
    const candidate = !!step && !!assertion && steps.some(s => s.executionId === step.executionId
      && s.command === 'method' && s.order < step.order && s.status === 'CONVERTED') && ['UNSUPPORTED_ASSERTION', 'PARTIAL_CONVERSION'].includes(category)
      && step.command === 'match' && !step.table && !step.docString && step.status !== 'FAILED'
      && !/[\u0060;()<>]|#\?|(?:call|eval|read|function)\b/.test(step.resolvedText)
      && /^match\s+(?:each\s+)?response(?:\b|\[)/.test(step.resolvedText);
    const authContext = steps.some(s=>s.executionId===executionId && (s.command==='headers' || s.command==='header' && /^header\s+(?:authorization|cookie)\s*=/i.test(s.resolvedText)
      || s.command==='form field' && /^form field\s+[\w.-]*nonce\s*=/i.test(s.resolvedText)));
    const blocked = sensitive || authContext || !source || !typescript.syntaxValid || !typescript.typeValid
      || !scenario || changedContexts.has(scenario.executionId)
      || steps.some(s => s.executionId === executionId && s.order < (step?.order ?? 0)
        && s.status !== 'CONVERTED');
    const eligible = candidate && !blocked;
    const key = [executionId ?? filename, assertion?.assertionId ?? step?.stepId, category, extra].join(':');
    const ordinal = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key, ordinal);
    unresolvedItems.push({
      id: key + ':' + ordinal,
      command:step?.command,
      blockedByLine:category==='CONTEXT_REQUIRED' || category==='UNSUPPORTED_STEP' || category==='UNSUPPORTED_ASSERTION'
        ? step?.blockedByLine : undefined,
      filename, sourceLine: step?.line ?? scenario?.line, stepId: step?.stepId,
      assertionId: assertion?.assertionId, assertionType: assertion?.type, scenarioId: scenario?.scenarioId,
      executionId, examplesRowId: scenario?.examplesRowId, category,
      conversionStatus: step?.status ?? scenario?.status ?? 'FAILED',
      examplesLine: scenario?.examplesRow?.line,
      resolvedSyntax: step ? sensitive ? '[REDACTED]' : step.resolvedText : undefined,
      originalSyntax: step ? sensitive ? '[REDACTED]' : syntax(step) : undefined,
      generated, requiredBehavior: behavior, reason, aiEligible: eligible,
      eligibilityReason: sensitive ? 'Security review required'
        : authContext ? 'Authorization context requires local review'
          : eligible ? 'Bounded response assertion with available local context. Review before sharing.'
        : blocked ? 'Missing or invalid context, compilation or dependency'
        : step?.resolvedText.includes('[*]') ? 'Wildcard projections require manual review. Confirm the intended field and matching rule.'
        : 'Requires deterministic repair or manual review',
      contextRequirements: context,
    });
  }

  for (const diag of typescript.diagnostics) {
    const step = owners.get(diag.line) ?? (sameCode ? steps.find(s => s.generatedLines.includes(diag.line)) : undefined);
    if (step) {
      diag.sourceLine = step.line;
      diag.stepId = step.stepId;
      diag.executionId = step.executionId;
    }
    if (sensitive || scanSecrets(diag.message, 'OUTPUT', patterns).length) diag.message = '[REDACTED]';
    item([2307, 2688].includes(diag.code) ? 'CONTEXT_REQUIRED' : 'INVALID_GENERATED_CODE',
      `${diag.phase} diagnostic TS${diag.code}`, 'Restore valid, type-safe Playwright code',
      step, [{ line: diag.line, column: diag.column }], String(diag.code));
  }
  for (const step of steps) {
    const assertion = assertions.find(a => a.stepId === step.stepId && a.executionId === step.executionId);
    if (assertion) {
      if (assertion.classification === 'MATCHED') continue;
      const category = step.status === 'FAILED' ? 'CONTEXT_REQUIRED'
        : assertion.classification === 'MISSING' ? 'MISSING_ASSERTION'
        : assertion.classification === 'UNSUPPORTED' ? 'UNSUPPORTED_ASSERTION' : 'PARTIAL_CONVERSION';
      item(category, assertion.reason, 'Preserve every condition of the original ' + step.command + ' assertion',
        step, assertion.generated);
    } else if (step.status !== 'CONVERTED') {
      const category = step.status === 'FAILED' || step.contextIssue ? 'CONTEXT_REQUIRED'
        : step.status === 'PARTIALLY_CONVERTED' ? 'PARTIAL_CONVERSION' : 'UNSUPPORTED_STEP';
      item(category, sensitive ? 'Unresolved source step' : step.reason ?? 'Unsupported syntax',
        'Preserve this step in its original execution order', step,
        sameCode ? step.generatedLines.map(line => ({ line, column: 1 })) : []);
    }
  }
  for (const scenario of scenarios) {
    if (changedContexts.has(scenario.executionId) || scenario.contextIssue) {
      item('CONTEXT_REQUIRED', scenario.contextIssue==='EXAMPLES' && scenario.reason ? scenario.reason+' — check Examples column names and placeholders' : 'Scenario setup, helper definitions, execution order, tags or Examples require review',
        'Restore the original execution context', undefined, [], '', scenario.executionId);
    }
  }
  if (!scenarios.length) item('CONTEXT_REQUIRED', 'No executable scenario', 'Provide a scenario');
  for (const d of duplicates.definite) {
    item('DUPLICATE_ASSERTION', 'Extra occurrence of an identical mapped assertion in this request stage',
      'Review repeated checks against the source', steps.find(s => s.executionId === d.executionId && d.stepIds.includes(s.stepId)),
      [d.original, d.repeated], String(d.stage), d.executionId);
  }

  function parity(values: typeof assertions) {
    const total = values.length;
    const matched = values.filter(a => a.classification === 'MATCHED').length;
    const partial = values.filter(a => a.classification === 'PARTIALLY_CONVERTED').length;
    return {
      total, matched, partial,
      missing: values.filter(a => a.classification === 'MISSING').length,
      unsupported: values.filter(a => a.classification === 'UNSUPPORTED').length,
      structuralCoverage: total ? matched / total : null,
      partialCoverage: total ? partial / total : null,
      semanticVerification: 'UNVERIFIED' as const, verified: 0, unverified: total,
    };
  }
  const report = {
    status: sensitive ? 'SECURITY_REVIEW' : typescript.diagnostics.length ? 'INVALID'
      : unresolvedItems.length || !conversion.complete ? 'INCOMPLETE'
      : !typescript.typeChecked || duplicates.potential.length ? 'REVIEW_REQUIRED' : 'STRUCTURALLY_VALID',
    scenarios: { total: scenarios.length, original: new Set(scenarios.map(s => s.scenarioId)).size,
      executions: scenarios.map(s => ({ executionId: s.executionId,
        parity: parity(assertions.filter(a => a.executionId === s.executionId)) })) },
    steps: {
      total: steps.length, original: new Set(steps.map(s => s.stepId)).size,
      converted: steps.filter(s => s.status === 'CONVERTED').length,
      partial: steps.filter(s => s.status === 'PARTIALLY_CONVERTED').length,
      unsupported: steps.filter(s => s.status === 'UNSUPPORTED').length,
      failed: steps.filter(s => s.status === 'FAILED').length,
    },
    assertions, parity: parity(assertions), duplicates, typescript, securityFindings, unresolvedItems,
  } as const;
  if (identityFindings.length) {
    // Filenames are also prefixes of every source and execution identifier.
    return JSON.parse(JSON.stringify(report, (_, value) =>
      typeof value === 'string' ? value.replaceAll(filename, '[REDACTED]') : value)) as typeof report;
  }
  return report;
}

export type ConversionReport = ReturnType<typeof validateConversion>;
