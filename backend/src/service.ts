import {
  renderProjectFeature, allowedValidationImports, convertFeature, identifyFeature, migrateKarate, parseKarate, validateConversion,
  type Conversion, type Feature, type ParseError, type SecurityFinding,
} from '@qe-bridge/conversion-core';
import {locate,type Remediation} from './parameterize.js';
import { describeFindings } from './security-findings.js';
import { aiConfig, migrateWithGroq } from './index.js';
import { limits, RequestError, type FeatureInput, type ModeOptions, type Operation } from './contracts.js';

export interface Services {
  environment: Readonly<Record<string, string | undefined>>;
  transport?: typeof fetch;
}

export function checkExpansion(feature: Feature) {
  const background = feature.background?.steps ?? [];
  const backgroundSize = JSON.stringify(background).length;
  let expanded = 0;
  let executions = 0;
  let steps = 0;
  for (const scenario of feature.scenarios) {
    const count = scenario.examples.reduce((n, examples) => n + Math.max(1, examples.rows.length), 0) || 1;
    executions += count;
    steps += count * (scenario.steps.length + (feature.background?.steps.length ?? 0));
    // Bound expansion before replacing a repeated placeholder with a large cell.
    const template = [scenario.name, ...scenario.steps.map(s => s.text + (s.docString?.content ?? ''))].join('\n');
    const placeholders = template.match(/<[\w.-]+>/g)?.length ?? 0;
    expanded += count * (template.length + backgroundSize);
    for (const examples of scenario.examples) {
      for (const row of examples.rows) {
        expanded += placeholders * row.cells.reduce((max, v) => Math.max(max, v.length), 0);
      }
    }
    if (executions > limits.executions || steps > limits.steps || expanded > limits.expandedCharacters) {
      throw new RequestError('TOO_LARGE');
    }
  }
}

function invalidKarate(errors: ParseError[]): never {
  const diagnostics = errors.map(({ code, line, column }) => ({
    code, line, column, message: code === 'INVALID_SYNTAX' ? 'Invalid Gherkin syntax.' : code,
  }));
  throw new RequestError('INVALID_KARATE', { diagnostics });
}

function dependencies(feature: ReturnType<typeof identifyFeature>) {
  const steps = [...(feature.background?.steps ?? []), ...feature.scenarios.flatMap(s => s.steps)];
  return steps.filter(s => /^(?:def\s+\w+\s*=\s*)?(?:call(?:once)?\s+|karate\.call(?:Single)?\s*\(|(?:request\s+)?read\s*\()/.test(s.text))
    .map(s => ({ stepId: s.stepId, line: s.line, code: 'UNRESOLVED_DEPENDENCY' as const }));
}

function mappings(conversion: Conversion) {
  return {
    scenarios: conversion.scenarios, steps: conversion.steps, assertions: conversion.assertions,
    warnings: conversion.warnings,
  };
}

function checkOutput(findings: SecurityFinding[]) {
  // Provider-only findings refer to rejected fragments. The retained output
  // remains available, but source and generated secrets must never be echoed.
  if (findings.some(f => f.origin !== 'PROVIDER')) {
    throw new RequestError('SECURITY_REVIEW', { securityFindings: findings });
  }
}

export async function processFile(operation: Operation, input: FeatureInput & { generatedCode?: string; remediations?:Remediation[] },
  options: ModeOptions, services: Services) {
  const { filename, source, generatedCode,remediations=[] } = input;
  const parameters=new Map(remediations.map(i=>[i.variable,i.variable]));
  const parsed = parseKarate(source);
  if (!parsed.ok) return invalidKarate(parsed.errors);
  const feature = identifyFeature(parsed.feature, filename);
  const unresolvedDependencies = dependencies(feature);
  const common = { ok: true as const, filename, remediations, environmentExample:remediations.map(i=>i.variable+"=").join("\n"), featureId: feature.featureId, unresolvedDependencies };
  if (operation === 'parse') {
    return {
      ...common, operation, feature, diagnostics: parsed.warnings, securityFindings: [],
      summary: { scenarios: feature.scenarios.length, steps: (feature.background?.steps.length ?? 0)
        + feature.scenarios.reduce((sum, s) => sum + s.steps.length, 0) },
    } as const;
  }

  checkExpansion(feature);
  if (operation === 'validate') {
    if (!generatedCode || !allowedValidationImports(generatedCode)) throw new RequestError('UNSAFE_REFERENCE');
    const baseline = parameters.size ? renderProjectFeature(parsed.feature,filename,{parameters,bindings:new Map(),inputs:[],destinations:new Map()}) : convertFeature(parsed.feature, filename);
    locate(remediations,[{path:filename+'.spec.ts',content:generatedCode}]);
    if(generatedCode!==baseline.code) for(const r of remediations) r.status='MANUAL_REVIEW_REQUIRED';
    const report = validateConversion(baseline, { source, code: generatedCode });
    checkOutput(report.securityFindings);
    return {
      ...common, operation, baseline: mappings(baseline), report,
      complete: remediations.every(i=>i.status==="PARAMETERIZED") && report.status === 'STRUCTURALLY_VALID' && !unresolvedDependencies.length,
      summary: { scenarios: report.scenarios.total, steps: report.steps.total, unresolved: report.unresolvedItems.length },
    } as const;
  }

  const enabled = !parameters.size && options.mode === 'ai-assisted' && aiConfig(services.environment).enabled;
  const result = enabled
    ? await migrateWithGroq(source, { filename, dataClassification: options.dataClassification },
      services.environment, services.transport)
    : await migrateKarate(source, { filename, enabled: false, parameters });
  if (!result.ok) return invalidKarate(result.errors);
  const { conversion, report } = result;
  locate(remediations,[{path:filename+'.spec.ts',content:result.code}]);
  checkOutput(report.securityFindings);
  return {
    ...common, operation, mode: options.mode ?? 'deterministic', aiOptIn: options.aiOptIn ?? false,
    modeWarnings: options.aiOptIn && !enabled ? [parameters.size?'AI_SCOPE_RESTRICTED':'AI_DISABLED'] : [],
    complete: remediations.every(i=>i.status==="PARAMETERIZED") && conversion.complete && report.status === 'STRUCTURALLY_VALID' && !unresolvedDependencies.length,
    ...(report.securityFindings.length ? {securityNotices:describeFindings(filename,report.securityFindings)} : {}),
    generatedCode: result.code, ...mappings(conversion), report,
    deterministic: report.ai.accepted.length ? {
      generatedCode: result.deterministic.code, ...mappings(result.deterministic),
    } : undefined,
    summary: { scenarios: report.scenarios.total, steps: report.steps.total, unresolved: report.unresolvedItems.length },
  } as const;
}

export type FileSuccess = Awaited<ReturnType<typeof processFile>>;
export type ParseResponse = Extract<FileSuccess, { operation: 'parse' }>;
export type ConvertResponse = Extract<FileSuccess, { operation: 'convert' }>;
export type ValidateResponse = Extract<FileSuccess, { operation: 'validate' }>;
