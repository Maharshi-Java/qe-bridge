import { env } from 'node:process';
import { migrateKarate, type MigrationOptions } from '@qe-bridge/conversion-core';
import { aiConfig, GroqProvider } from './groq.js';

export { aiConfig, GroqProvider };

export function migrateWithGroq(source: string,
  options: Pick<MigrationOptions, 'filename' | 'dataClassification' | 'secretPatterns'> = {},
  environment: Readonly<Record<string, string | undefined>> = env,
  transport: typeof fetch = fetch) {
  const config = aiConfig(environment);
  return migrateKarate(source, {
    ...options, enabled: config.enabled, maxInputSize: config.maxInputSize,
    provider: new GroqProvider(environment, transport),
  });
}
