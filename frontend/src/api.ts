import type { DetailedFinding } from '../../backend/src/security-findings';
import type { HealthResponse } from '../../backend/src/app.js';
import type { ConvertRequest, ErrorCode, FeatureInput, ValidationInput } from '../../backend/src/contracts.js';
import type { ConvertResponse, ParseResponse, ValidateResponse } from '../../backend/src/service.js';

export type { ConvertResponse, ParseResponse, ValidateResponse, HealthResponse };
export type Action = 'parse' | 'convert' | 'validate';
export interface DocumentState extends FeatureInput {
    originalSource?:string;
  code: string;
  sample?: boolean;
  inline?:import('./InlineDependencies').InlineSession;
  parsed?: ParseResponse;
  converted?: ConvertResponse;
  validated?: ValidateResponse;
  edited?: boolean;
  error?: string;
  retry?: Action;
  recovery?:import('../../backend/src/parameterize').Recovery;
  findings?: DetailedFinding[];
  rescan?: Action;
}

export const sample = (): DocumentState => ({
  filename: 'items.feature', sample: true, code: '',
  source: `@api @read
Feature: Read demo items
  Background:
    * url 'https://demo.invalid'

  @smoke
  Scenario: Read one item
    Given path 'items', 1
    When method get
    Then status 200
    And match response.id == 1`,
});

export const api = 'http://127.0.0.1:3000/api/';
const messages: Partial<Record<ErrorCode, string>> = {
  INVALID_SCHEMA: 'Request unsupported. Check that the local backend is running the current build.',
  INVALID_KARATE: 'Invalid Karate syntax. Check the feature and scenario headings.',
  SECURITY_REVIEW: 'Security check blocked this file. Remove sensitive values before retrying.',
  TOO_LARGE: 'The file or expanded conversion exceeds the backend limit.',
  EMPTY_INPUT: 'Enter non-empty content.',
  UNSAFE_REFERENCE: 'Only generated Playwright imports and node:util are allowed.',
  BUSY: 'The backend is busy. Retry in a moment.',
  UNSAFE_FILENAME: 'Use a simple .feature filename without paths.',
  FORBIDDEN: 'This workspace origin is not allowed by the backend.',
};

export class ApiError extends Error {
  constructor(message:string,readonly findings?:DetailedFinding[],readonly recovery?:DocumentState['recovery']) {super(message);}
}

export async function request(path: 'health'): Promise<HealthResponse>;
export async function request(path: 'parse', body: FeatureInput): Promise<ParseResponse>;
export async function request(path: 'convert', body: ConvertRequest): Promise<ConvertResponse>;
export async function request(path: 'validate', body: ValidationInput): Promise<ValidateResponse>;
export async function request(path: Action | 'health', body?: unknown) {
  const response = await fetch(api + path, {
    method: body ? 'POST' : 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(path === 'health' ? 5000 : 120000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.ok !== true || (path !== 'health' && data.operation !== path)) {
    const code: ErrorCode = data?.error?.code;
    const line = data?.error?.diagnostics?.[0]?.line;
    throw new ApiError((messages[code] || 'The backend could not process this request.')
      + (Number.isInteger(line) ? ` Check line ${line}.` : ''), data?.error?.securityFindings,data?.error?.recovery);
  }
  return data;
}

export const bytes = (text: string) => new TextEncoder().encode(text).length;

export async function readFeatures(picked: File[], current: DocumentState[], max: number, size: number) {
  const files: DocumentState[] = [];
  const errors: string[] = [];
  const names = new Set(current.map(f => f.filename.toLowerCase()));
  for (const file of picked) {
    const name = file.name;
    if (current.length + files.length >= max) {
      errors.push(`Only ${max} files can be open. Remaining files were not loaded.`);
      break;
    }
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9_. -]{0,110}\.feature$/i.test(name) || name.includes('..')
      || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]) *\./i.test(name)) {
      errors.push(`${name} needs a valid .feature filename.`);
    } else if (names.has(name.toLowerCase())) {
      errors.push(`${name} is already open. Rename the duplicate to load it.`);
    } else if (file.size > size) {
      errors.push(`${name} exceeds ${size / 1024} KiB.`);
    } else {
      try {
        const source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
        if (source.includes('\0')) throw new Error();
        files.push({ filename: name, source, code: '' });
        names.add(name.toLowerCase());
      } catch {
        errors.push(`${name} could not be read as UTF-8 text.`);
      }
    }
  }
  return { files, errors };
}

export function exportName(name: string, report = false) {
  const stem = name.replace(/\.feature$/i, '').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 110);
  return (stem || 'migration') + (report ? '.report.json' : '.spec.ts');
}

export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function currentResult(doc: DocumentState) {
  return doc.edited ? doc.validated : doc.converted;
}
