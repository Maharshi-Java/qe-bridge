// Request IDs are local aliases. Stable source IDs contain filenames and stay local.
export interface MappingRequest {
  itemId: string;
  stepId: string;
  assertionId: string;
  syntax: string;
  requiredBehavior: string;
  target: string;
  context: string;
}

export interface Candidate {
  itemId: string;
  stepId: string;
  assertionIds: string[];
  fragment: string;
  assertionMappings: { assertionId: string; statements: number[] }[];
  warnings: string[];
  limitations: string[];
}

export interface MappingResponse {
  mappings: Candidate[];
}

export type ProviderFailure = 'CONFIGURATION' | 'UNAUTHORIZED' | 'RATE_LIMIT' | 'TIMEOUT'
  | 'NETWORK' | 'PROVIDER_ERROR' | 'MALFORMED_RESPONSE' | 'INPUT_TOO_LARGE' | 'OUTPUT_TOO_LARGE';

export type ProviderResult = { ok: true; value: unknown } | { ok: false; reason: ProviderFailure };
export interface AIProvider {
  configured?(): boolean;
  propose(request: Readonly<MappingRequest>): Promise<ProviderResult>;
}

export class MockAIProvider implements AIProvider {
  readonly requests: MappingRequest[] = [];

  constructor(private readonly reply: (request: Readonly<MappingRequest>) => unknown) {}

  async propose(request: Readonly<MappingRequest>): Promise<ProviderResult> {
    this.requests.push(request);
    return { ok: true, value: await this.reply(request) };
  }
}

const string = { type: 'string' };
const array = <T extends object>(items: T) => ({ type: 'array', items });
const object = <T extends Record<string, object>>(properties: T) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});

export const mappingSchema = object({
  mappings: array(object({
    itemId: string, stepId: string, fragment: string, assertionIds: array(string),
    assertionMappings: array(object({ assertionId: string, statements: array({ type: 'integer' }) })),
    warnings: array(string), limitations: array(string),
  })),
});

function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(v => typeof v === 'string');
}

// Validate locally even if the API advertised schema-constrained output.
export function isResponse(value: unknown): value is MappingResponse {
  return exact(value, ['mappings']) && Array.isArray(value.mappings)
    && value.mappings.every((c: unknown) => exact(c, Object.keys(mappingSchema.properties.mappings.items.properties))
      && typeof c.itemId === 'string' && typeof c.stepId === 'string' && typeof c.fragment === 'string'
      && strings(c.assertionIds) && strings(c.warnings) && strings(c.limitations)
      && Array.isArray(c.assertionMappings) && c.assertionMappings.every((a: unknown) =>
        exact(a, ['assertionId', 'statements']) && typeof a.assertionId === 'string'
        && Array.isArray(a.statements) && a.statements.every(Number.isSafeInteger)));
}
