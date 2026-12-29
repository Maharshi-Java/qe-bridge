import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Candidate, FileResult } from './convert-project.js';
import type { Output, Profile, Settings } from './profiles.js';
import { revisionText, type GeneratedInput } from './revision.js';
import { RequestError } from './contracts.js';

export function revisionOf(revision: string, profile: Profile, settings: Settings, files: GeneratedInput[]) {
  return createHash('sha256').update(revisionText(revision, profile, settings, files)).digest('hex');
}

// A process-local key authenticates only server-issued AI baseline records.
// No project cache, provider request or provider credential is retained.
const key = randomBytes(32);
type Identity = { projectId: string; revision: string; profile: Profile; settings: Settings };
function signature(id: Identity, payload: string) {
  return createHmac('sha256', key).update(JSON.stringify([id.projectId,id.revision,id.profile,id.settings,payload])).digest();
}
interface Assisted { source: string; path: string; content: string; mappings: FileResult['mappings']; origins: FileResult['origins'] }
export function receipt(id: Identity, files: Output[], results: FileResult[]) {
  const items: Assisted[] = [];
  for (const r of results) {
    if (!r.origins?.some(o=>o.origin==='AI_ASSISTED') || !r.output) continue;
    items.push({ source: r.source, path: r.output, content: files.find(f => f.path === r.output)!.content,
      mappings: r.mappings, origins: r.origins });
  }
  if (!items.length) return;
  const payload = Buffer.from(JSON.stringify(items)).toString('base64url');
  return signature(id, payload).toString('hex') + '.' + payload;
}
export function restore(candidate: Candidate, token: unknown) {
  if (token === undefined) return;
  if (typeof token !== 'string' || token.length > 4194304 || token[64] !== '.') throw new RequestError('INVALID_SCHEMA');
  const mac = Buffer.from(token.slice(0,64), 'hex'), payload = token.slice(65);
  if (mac.length !== 32 || !timingSafeEqual(mac, signature(candidate, payload))) throw new RequestError('STALE_PROJECT');
  const records: Assisted[] = JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));
  for (const record of records) {
    const file = candidate.files.find(f => f.path === record.path);
    const result = candidate.results.find(r => r.source === record.source && r.output === record.path);
    if (!file || !result) throw new RequestError('STALE_PROJECT');
    file.content = record.content;
    file.origin = 'MIXED';
    result.mappings = record.mappings;
    result.origins = record.origins;
  }
}
