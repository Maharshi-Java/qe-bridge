import { planFor, approve } from './candidates.js';
import { convertFeature, renderFeature, validationInput, type Conversion } from './converter.js';
import { parseKarate } from './parser.js';
import { isResponse, type AIProvider, type ProviderFailure } from './provider.js';
import { scanSecrets, type SecurityFinding } from './security.js';
import { validateConversion, type ConversionReport, type UnresolvedItem } from './validate.js';

export interface MigrationOptions {
  filename?: string;
  parameters?:Map<string,string>;
  enabled?: boolean;
  dataClassification?: 'synthetic' | 'approved-sanitized';
  provider?: AIProvider;
  maxInputSize?: number;
  secretPatterns?: readonly RegExp[];
}

export type ConversionOrigin = 'DETERMINISTIC' | 'AI_ASSISTED' | 'UNRESOLVED';
export type AIWarning = ProviderFailure | 'APPROVAL_REQUIRED' | 'SECURITY_BLOCK' | 'INSUFFICIENT_CONTEXT'
  | 'MAPPING_CONFLICT' | 'INVALID_FRAGMENT' | 'VALIDATION_FAILED' | 'REVIEW_LIMITATIONS';

export interface Decision {
  itemId: string;
  stepId: string;
  assertionId: string;
  executionId: string;
  reason?: AIWarning;
}

function key(step: { stepId: string; executionId: string }) {
  return step.executionId + ':' + step.stepId;
}

function regression(previous: ConversionReport, next: ConversionReport, target: string,
  before: Conversion, after: Conversion) {
  if (!next.typescript.syntaxValid || !next.typescript.typeValid || next.securityFindings.length
    || next.duplicates.definite.length || next.duplicates.potential.length
    || next.parity.total !== previous.parity.total || next.parity.matched !== previous.parity.matched + 1
    || next.parity.missing > previous.parity.missing || before.steps.length !== after.steps.length) return true;

  const oldLines = before.code.split('\n');
  const newLines = after.code.split('\n');
  for (const [i, old] of before.steps.entries()) {
    const updated = after.steps[i];
    if (key(old) !== key(updated)) return true;
    if (key(updated) === target) {
      if (old.status === 'CONVERTED' || updated.status !== 'CONVERTED') return true;
    } else if (old.status !== updated.status) return true;
    // A previously unconsumed HTTP result may now need a local binding.
    const normalize = (line: string) => line.trim().replace(/^const response\d+ = await request\./, 'await request.');
    if (old.generatedLines.some((line, j) => !updated.generatedLines[j]
      || normalize(oldLines[line - 1]) !== normalize(newLines[updated.generatedLines[j] - 1]))) return true;
  }
  return previous.assertions.some((old, i) => {
    const current = next.assertions[i];
    return !current || key(old) !== key(current) || current.assertionId !== old.assertionId
      || current.classification !== (key(old) === target ? 'MATCHED' : old.classification);
  });
}

export async function migrateKarate(source: string, options: MigrationOptions = {}) {
  const parsed = parseKarate(source);
  if (!parsed.ok) {
    if (!scanSecrets(source, 'INPUT', options.secretPatterns).length) return parsed;
    return { ok: false as const, errors: parsed.errors.map(e => ({ ...e, message: '[REDACTED]' })) };
  }
  const feature = parsed.feature;
  const filename = options.filename ?? '<memory>';
  const enabled = options.enabled === true && !options.parameters?.size;
  const patterns = options.secretPatterns;
  const sensitiveName = scanSecrets(filename, 'MAPPING', patterns).length > 0;
  const protectedFile = /(?:^|[\\/])(?:\.env(?:\..*)?|(?:auth|credentials|secrets?)(?:[._-].*)?|.*\.(?:pem|key|pfx))$/i.test(filename);
  const deterministic = options.parameters?.size
    ? renderFeature(parsed.feature, filename, new Map(), {parameters:options.parameters,inputs:[],bindings:new Map(),destinations:new Map()})
    : convertFeature(parsed.feature, filename);
  const validate = (result: Conversion) => {
    validationInput.set(result.steps, { source, code: result.code });
    return validateConversion(result, { source, secretPatterns: patterns });
  };
  const originalReport = validate(deterministic);
  let conversion = deterministic;
  let report = originalReport;
  let attempted = false;
  const accepted: Decision[] = [];
  const rejected: Decision[] = [];
  const warnings = new Set<AIWarning>();
  const findings: SecurityFinding[] = [];
  const supplements = new Map<string, (response: string) => string[]>();
  const processed = new Set<string>();
  const approved = options.dataClassification === 'synthetic' || options.dataClassification === 'approved-sanitized';
  const limit = options.maxInputSize ?? 4096;
  const size = (text: string) => new TextEncoder().encode(text).length;

  async function resolve(item: UnresolvedItem, decision: Decision): Promise<AIWarning | undefined> {
    if (protectedFile) return 'SECURITY_BLOCK';
    if (!approved) return 'APPROVAL_REQUIRED';
    const provider = options.provider;
    if (!provider) return 'CONFIGURATION';
    const target = key(decision);
    const locations = conversion.steps.filter(s => key(s) === target);
    if (locations.length !== 1 || locations[0].status === 'CONVERTED' || supplements.has(target)
      || conversion.assertions.filter(a => key(a) === target && a.assertionId === decision.assertionId).length !== 1) {
      return 'MAPPING_CONFLICT';
    }
    let plan;
    try {
      plan = planFor(item, processed.size);
    } catch {
      return 'INSUFFICIENT_CONTEXT';
    }
    if (!plan) return 'INSUFFICIENT_CONTEXT';
    const text = JSON.stringify(plan.request);
    if (!Number.isSafeInteger(limit) || size(text) > Math.min(limit, 16384)) return 'INPUT_TOO_LARGE';
    const risks = scanSecrets(text, 'MAPPING', patterns);
    if (risks.length) {
      findings.push(...risks);
      return 'SECURITY_BLOCK';
    }
    if (provider.configured && !provider.configured()) return 'CONFIGURATION';
    attempted = true;
    const response = await provider.propose(plan.request);
    if (!response.ok) return response.reason;
    const raw = JSON.stringify(response.value);
    if (!raw) return 'MALFORMED_RESPONSE';
    if (size(raw) > 32768) return 'OUTPUT_TOO_LARGE';
    const outputRisks = scanSecrets(raw, 'PROVIDER', patterns);
    if (isResponse(response.value)) {
      for (const candidate of response.value.mappings) {
        for (const field of [candidate.fragment, ...candidate.warnings, ...candidate.limitations]) {
          outputRisks.push(...scanSecrets(field, 'PROVIDER', patterns));
        }
      }
    }
    if (outputRisks.length) {
      findings.push(...outputRisks);
      return 'SECURITY_BLOCK';
    }
    if (!isResponse(response.value)) return 'MALFORMED_RESPONSE';
    const { mappings } = response.value;
    if (mappings.length !== 1) return 'MAPPING_CONFLICT';
    const candidate = mappings[0];
    if (candidate.warnings.length || candidate.limitations.length) return 'REVIEW_LIMITATIONS';
    if (candidate.itemId !== plan.request.itemId || candidate.stepId !== plan.request.stepId) return 'MAPPING_CONFLICT';
    const renderer = approve(plan, candidate);
    if (!renderer) return 'INVALID_FRAGMENT';

    const trial = new Map(supplements).set(target, renderer);
    const updated = renderFeature(feature, filename, trial);
    const reviewed = validate(updated);
    if (reviewed.securityFindings.length) {
      findings.push(...reviewed.securityFindings);
      return 'SECURITY_BLOCK';
    }
    if (regression(report, reviewed, target, conversion, updated)) return 'VALIDATION_FAILED';
    supplements.set(target, renderer);
    conversion = updated;
    report = reviewed;
  }

  if (enabled && originalReport.securityFindings.length) warnings.add('SECURITY_BLOCK');
  while (enabled && !originalReport.securityFindings.length) {
    const item = report.unresolvedItems.find(i => i.aiEligible && !processed.has(i.id));
    if (!item || !item.stepId || !item.assertionId || !item.executionId) break;
    processed.add(item.id);
    const decision = { itemId: item.id, stepId: item.stepId, assertionId: item.assertionId, executionId: item.executionId };
    let reason: AIWarning | undefined;
    try {
      reason = await resolve(item, decision);
    } catch {
      reason = 'VALIDATION_FAILED';
    }
    if (!reason) accepted.push(decision);
    else {
      rejected.push({ ...decision, reason });
      warnings.add(reason);
      if (['CONFIGURATION', 'UNAUTHORIZED', 'SECURITY_BLOCK', 'RATE_LIMIT', 'NETWORK', 'TIMEOUT'].includes(reason)) break;
    }
  }

  const safeId = (id: string) => sensitiveName ? id.replaceAll(filename, '[REDACTED]') : id;
  const origins = conversion.steps.map((s, i) => ({
    stepId: safeId(s.stepId), executionId: safeId(s.executionId), generatedLines: s.generatedLines,
    assistedLines: supplements.has(key(s)) ? s.generatedLines.slice(deterministic.steps[i].generatedLines.length) : [],
    origin: (supplements.has(key(s)) ? 'AI_ASSISTED'
      : s.status === 'CONVERTED' ? 'DETERMINISTIC' : 'UNRESOLVED') as ConversionOrigin,
  }));
  return {
    ok: true as const, deterministic, originalReport, conversion, code: conversion.code,
    report: {
      ...report, status: findings.some(f=>f.origin!=='PROVIDER') ? 'SECURITY_REVIEW' : accepted.length && report.status === 'STRUCTURALLY_VALID' ? 'REVIEW_REQUIRED' : report.status,
      securityFindings: [...report.securityFindings, ...findings], originalAssertions: originalReport.assertions,
      origins, humanReviewRequired: !!options.parameters?.size || accepted.length > 0 || report.status !== 'STRUCTURALLY_VALID',
      ai: { enabled, attempted, accepted, rejected, warnings: [...warnings] },
    },
  };
}
