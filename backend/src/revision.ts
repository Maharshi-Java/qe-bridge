import type { Profile, Settings } from './profiles.js';

export interface GeneratedInput { path: string; content: string }

// Identical ordering in Node and the browser. File order has no semantic meaning.
export function revisionText(revision: string, profile: Profile, settings: Settings, files: GeneratedInput[]) {
  return JSON.stringify([revision, profile, Object.entries(settings).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0),
    files.map(f => [f.path, f.content]).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)]);
}
