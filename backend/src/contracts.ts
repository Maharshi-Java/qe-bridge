import {admission,type Recovery,type Remediation} from './parameterize.js';
import { describeFindings,type SecurityStage, type DetailedFinding } from './security-findings.js';
import { Buffer } from 'node:buffer';
import { scanSecrets, type ParseError, type SecurityFinding } from '@qe-bridge/conversion-core';

export const limits = {
  jsonBytes: 1048576, sourceBytes: 65536, generatedBytes: 262144, files: 5,
  executions: 100, steps: 500, expandedCharacters: 1048576, concurrent: 2,
} as const;
export type Operation = 'parse' | 'convert' | 'validate';
export interface FeatureInput { filename: string; source: string; parameterize?:boolean }
export interface ValidationInput extends FeatureInput { generatedCode: string }
export type ModeOptions =
  | { mode?: 'deterministic'; aiOptIn?: false }
  | { mode: 'ai-assisted'; aiOptIn: true; dataClassification: 'synthetic' | 'approved-sanitized' };
export type SingleOrBatch<T> = T | { files: T[] };
export type ParseRequest = SingleOrBatch<FeatureInput>;
export type ConvertRequest = SingleOrBatch<FeatureInput> & ModeOptions;
export type ValidateRequest = SingleOrBatch<ValidationInput>;

export const errors = {
  EXPORT_BLOCKED: [409, 'Package requires current validation and completed review.'],
  STALE_PROJECT: [409, 'Project revision changed. Import and analyze again.'],
  INVALID_PROFILE: [400, 'Invalid project profile, convention or directory.'],
  OUTPUT_COLLISION: [409, 'Generated paths conflict. Change the profile settings.'],
  INVALID_ARCHIVE: [400, 'Invalid, nested or unsupported archive.'],
  UNSAFE_PATH: [400, 'Unsafe or sensitive project path.'],
  DUPLICATE_PATH: [400, 'Duplicate or conflicting project paths.'],
  INVALID_JSON: [400, 'Malformed JSON.'],
  INVALID_SCHEMA: [400, 'Check the required fields, types and allowed options.'],
  UNSAFE_FILENAME: [400, 'Use a plain .feature filename without a path.'],
  DUPLICATE_FILENAME: [400, 'Each file must have a unique name.'],
  EMPTY_INPUT: [400, 'Non-empty source and, for validation, generatedCode are required.'],
  UNSUPPORTED_MODE: [400, 'Supported modes are deterministic and ai-assisted.'],
  AI_OPT_IN_REQUIRED: [400, 'AI assistance requires explicit opt-in and approved data classification.'],
  UNSAFE_REFERENCE: [400, 'External module paths and compiler directives are not permitted.'],
  INVALID_KARATE: [422, 'Karate parsing failed.'],
  SECURITY_REVIEW: [422, 'Sensitive content detected. Sanitize the input before continuing.'],
  TOO_LARGE: [413, 'Request, file or expansion limit exceeded.'],
  JSON_REQUIRED: [415, 'Only uncompressed application/json requests are accepted.'],
  FORBIDDEN: [403, 'Host or origin not allowed.'],
  NOT_FOUND: [404, 'Endpoint not found.'],
  BUSY: [429, 'Conversion capacity reached. Try again later.'],
  INTERNAL: [500, 'The request could not be processed.'],
} as const;
export type ErrorCode = keyof typeof errors;
export interface Failure {
  ok: false;
  filename?: string;
  error: { code: ErrorCode; message: string; diagnostics?: ParseError[]; securityFindings?: DetailedFinding[]; recovery?:Recovery; stage?:SecurityStage };
}
export class RequestError extends Error {
  constructor(readonly code: ErrorCode, readonly details: {diagnostics?: ParseError[]; securityFindings?: SecurityFinding[]; recovery?:Recovery; stage?:SecurityStage; path?:string} = {}) {
    super(errors[code][1]);
  }
}

export function failure(error: unknown, filename?: string, classification?:Extract<ModeOptions,{mode:'ai-assisted'}>['dataClassification']): Failure {
  const issue = error instanceof RequestError ? error : new RequestError('INTERNAL');
  const {securityFindings,diagnostics,recovery}=issue.details;
  const stage=issue.details.stage ?? (securityFindings?.length ? securityFindings.some(f=>f.origin==='INPUT')?'INPUT':'OUTPUT' : undefined);
  return { ok:false, filename, error:{code:issue.code,message:issue.message,diagnostics,stage,recovery,
    securityFindings:securityFindings && describeFindings(issue.details.path ?? filename ?? "Project",securityFindings,100,classification,issue.details.stage)} };
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function fields(body: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(body).some(name => !allowed.includes(name))) throw new RequestError('INVALID_SCHEMA');
}

export function modeOptions(body: Record<string, unknown>): ModeOptions {
  if (body.mode === 'ai-assisted') {
    if (body.aiOptIn !== true || (body.dataClassification !== 'synthetic'
      && body.dataClassification !== 'approved-sanitized')) throw new RequestError('AI_OPT_IN_REQUIRED');
    return { mode: body.mode, aiOptIn: true, dataClassification: body.dataClassification };
  }
  if (body.mode !== undefined && body.mode !== 'deterministic') throw new RequestError('UNSUPPORTED_MODE');
  if ((body.aiOptIn !== undefined && body.aiOptIn !== false) || body.dataClassification !== undefined) {
    throw new RequestError('INVALID_SCHEMA');
  }
  return { mode: 'deterministic', aiOptIn: false };
}

export function envelope(value: unknown, operation: Operation) {
  if (!record(value)) throw new RequestError('INVALID_SCHEMA');
  const batch = Object.hasOwn(value, 'files');
  const files = batch ? value.files : [value];
  if (!Array.isArray(files) || !files.length) throw new RequestError('INVALID_SCHEMA');
  if (files.length > limits.files) throw new RequestError('TOO_LARGE');
  const options = operation === 'convert' ? modeOptions(value) : modeOptions({});
  if (batch) fields(value, operation === 'convert' ? ['files', 'mode', 'aiOptIn', 'dataClassification'] : ['files']);
  return { batch, files: files as unknown[], options };
}

export function safeName(value: unknown) {
  if (!record(value) || typeof value.filename !== 'string') return;
  const name = value.filename;
  if (/^[a-zA-Z0-9_][a-zA-Z0-9_. -]{0,110}\.feature$/i.test(name) && !name.includes('..')
    && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]) *\./i.test(name) && !scanSecrets(name, 'MAPPING').length) return name;
}

export function readInput(value: unknown, operation: Operation, batch: boolean): FeatureInput & { generatedCode?: string; remediations?:Remediation[] } {
  if (!record(value) || typeof value.filename !== 'string' || typeof value.source !== 'string') {
    throw new RequestError('INVALID_SCHEMA');
  }
  const filename = safeName(value);
  if (!filename) throw new RequestError('UNSAFE_FILENAME');
  if(value.parameterize!==undefined && typeof value.parameterize!=='boolean') throw new RequestError('INVALID_SCHEMA');
  const allowed = ['filename', 'source','parameterize'];
  if (!batch && operation === 'convert') allowed.push('mode', 'aiOptIn', 'dataClassification');
  if (operation === 'validate') allowed.push('generatedCode');
  fields(value, allowed);
  const { source, generatedCode } = value;
  if (operation === 'validate' && typeof generatedCode !== 'string') throw new RequestError('INVALID_SCHEMA');
  if (!source.trim() || (typeof generatedCode === 'string' && !generatedCode.trim())) throw new RequestError('EMPTY_INPUT');
  if (Buffer.byteLength(source) > limits.sourceBytes ||
    (typeof generatedCode === 'string' && Buffer.byteLength(generatedCode) > limits.generatedBytes)) {
    throw new RequestError('TOO_LARGE');
  }
  const safe=admission(filename,source,value.parameterize===true);
  const securityFindings=safe.findings;
  if (typeof generatedCode === 'string') securityFindings.push(...scanSecrets(generatedCode, 'OUTPUT'));
  if (securityFindings.length) throw new RequestError('SECURITY_REVIEW', { securityFindings,recovery:safe.recovery });
  return { filename, source:safe?.source ?? source, remediations:safe?.items, generatedCode: typeof generatedCode === 'string' ? generatedCode : undefined };
}
