export interface Tag {
  name: string;
  line: number;
}

export interface Row {
  line: number;
  cells: string[];
}

export const commands = [
  'url', 'path', 'param', 'params', 'header', 'headers', 'request', 'method',
  'status', 'match', 'assert', 'def', 'set', 'print', 'configure', 'form field', 'eval delete',
] as const;

export interface Step {
  line: number;
  keyword: string;
  text: string;
  command: typeof commands[number] | 'unknown';
  docString?: { line: number; content: string; mediaType?: string };
  table?: Row[];
}

export interface Examples {
  name: string;
  line: number;
  tags: Tag[];
  header?: Row;
  rows: Row[];
}

export interface Background {
  name: string;
  line: number;
  description: string;
  steps: Step[];
}

export interface Scenario extends Background {
  kind: 'scenario' | 'outline';
  tags: Tag[];
  examples: Examples[];
}

export interface Feature {
  name: string;
  line: number;
  description: string;
  tags: Tag[];
  background?: Background;
  scenarios: Scenario[];
}

export interface ParseError {
  code: 'EMPTY_INPUT' | 'MISSING_FEATURE' | 'INVALID_SYNTAX' | 'UNSUPPORTED_RULE';
  message: string;
  line: number;
  column: number;
}

export interface UnsupportedStep {
  code: 'UNSUPPORTED_STEP';
  line: number;
  text: string;
}

export type ParseResult =
  | { ok: true; feature: Feature; warnings: UnsupportedStep[] }
  | { ok: false; errors: ParseError[] };
