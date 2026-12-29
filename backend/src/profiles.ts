import { posix } from 'node:path';
import ts from 'typescript';
import { analyzeTypeScript, scanSecrets } from '@qe-bridge/conversion-core';
import { RequestError } from './contracts.js';
import { bound } from './archive.js';
import { excluded } from './project-policy.js';

export type Profile = 'standard' | 'api-client' | 'fixture';
export interface Settings {
  testDir: string; helperDir: string; fixtureDir: string; clientDir: string; dataDir: string;
  imports: 'extensionless' | 'js'; naming: 'preserve' | 'kebab';
}
export function layout(profile: unknown = 'standard', input: unknown = {}) {
  const invalid = () => new RequestError('INVALID_PROFILE');
  if (profile !== 'standard' && profile !== 'api-client' && profile !== 'fixture') throw invalid();
  const settings: Settings = {
    testDir: profile === 'api-client' ? 'tests/api' : 'tests', helperDir: 'helpers', fixtureDir: 'fixtures',
    clientDir: 'clients', dataDir: 'test-data', imports: 'extensionless', naming: 'preserve',
  };
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid();
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(settings, key) || typeof value !== 'string') throw invalid();
    if (key === 'imports' || key === 'naming') {
      if (!(key === 'imports' ? ['js','extensionless'] : ['preserve','kebab']).includes(value)) throw invalid();
    } else if (value.length > 80 || value.split('/').some(p => !/^[a-zA-Z0-9_-]+$/.test(p)
      || /^(?:con|aux|prn|nul|com\d|lpt\d)$/i.test(p)) || excluded(value + '/file') || scanSecrets(value).length) throw invalid();
    Object.assign(settings, { [key]: value });
  }
  const dirs = [settings.testDir,settings.helperDir,settings.fixtureDir,settings.clientDir,settings.dataDir];
  if (new Set(dirs.map(d => d.toUpperCase())).size !== dirs.length) throw new RequestError('OUTPUT_COLLISION');
  function name(source: string) {
    const stem = source.replace(/\.feature$/i, '');
    if (settings.naming === 'preserve') return stem;
    const file = posix.basename(stem).replace(/([a-z])([A-Z])/g, '$1-$2').replace(/[ _]+/g, '-').toLowerCase();
    return posix.join(posix.dirname(stem), file);
  }
  function specifier(from: string, target: string) {
    const path = posix.relative(posix.dirname(from), target).replace(/\.ts$/, settings.imports === 'js' ? '.js' : '');
    return JSON.stringify(path.startsWith('../') ? path : './' + path);
  }
  return { profile: profile as Profile, settings, name, specifier };
}
export type Layout = ReturnType<typeof layout>;
export type Origin = 'DETERMINISTIC' | 'AI_ASSISTED' | 'MIXED' | 'COPIED_APPROVED_DATA' | 'MANUAL_REVIEW_REQUIRED';
export type Status = 'CONVERTED' | 'PARTIALLY_CONVERTED' | 'BLOCKED' | 'UNSUPPORTED' | 'FAILED';
export interface Output {
  path: string; content: string; sources: string[]; dependencies: string[];
  kind: 'TEST' | 'HELPER' | 'CLIENT' | 'FIXTURE' | 'CONFIGURATION' | 'DATA';
  origin: Origin; status: Status;
}
export function checkOutputs(files: Output[]) {
  const names = new Set<string>(), folders = new Set<string>();
  let bytes = 0;
  for (const f of files) {
    const name = f.path.normalize('NFC').toUpperCase();
    if (name.startsWith('/') || /[:\\]/.test(name) || name.split('/').some(p => !p || p === '.' || p === '..')
      || name.length > 340 || (f.path !== '.env.example' && excluded(f.path))) throw new RequestError('INVALID_PROFILE');
    let parent = posix.dirname(name);
    while (parent !== '.') {
      if (names.has(parent)) throw new RequestError('OUTPUT_COLLISION');
      folders.add(parent);
      parent = posix.dirname(parent);
    }
    if (names.has(name) || folders.has(name)) throw new RequestError('OUTPUT_COLLISION');
    names.add(name);
    bound(bytes += Buffer.byteLength(f.content), 4 * 1024 * 1024);
    if (scanSecrets(f.content,'OUTPUT').length || scanSecrets(f.path).length) throw new RequestError('SECURITY_REVIEW');
  }
  const paths = new Set(files.map(f => f.path));
  const issues: { path: string; reason: string; line?: number; code?: number }[] = [];
  for (const path of ['playwright.config.ts', '.env.example']) {
    if (!paths.has(path)) issues.push({ path, reason: 'Missing candidate configuration' });
  }
  const environment = new Set((files.find(f => f.path === '.env.example')?.content ?? '')
    .split('\n').map(row => row.split('=')[0]));
  for (const f of files) {
    for (const dep of f.dependencies) {
      if (!paths.has(dep)) issues.push({ path: f.path, reason: 'Missing generated dependency ' + dep });
    }
    if (!f.path.endsWith('.ts')) continue;
    const { results, file } = analyzeTypeScript(f.content, false);
    function checkNames(node: ts.Node) {
      if (ts.isPropertyAccessExpression(node) && node.expression.getText(file) === 'process.env'
          && !environment.has(node.name.text)) issues.push({ path: f.path, reason: 'Missing configuration placeholder' });
      ts.forEachChild(node, checkNames);
    }
    checkNames(file);
    for (const d of results.diagnostics) issues.push({ path: f.path, reason: 'TypeScript syntax', line: d.line, code: d.code });
    for (const ref of ts.preProcessFile(f.content, true, true).importedFiles) {
      if (['@playwright/test','node:util','node:fs'].includes(ref.fileName)) continue;
      const target = posix.join(posix.dirname(f.path), ref.fileName.replace(/\.js$/, '') + '.ts');
      if (!/^\.\.?\//.test(ref.fileName) || !paths.has(target) || !f.dependencies.includes(target)) {
        issues.push({ path: f.path, reason: 'Broken or unapproved import' });
      }
    }
  }
  return { syntaxAndLinksValid: !issues.length, issues, bytes, semanticVerification: 'UNVERIFIED' as const };
}

export function framework(plan: Layout) {
  const { settings, profile } = plan;
  const files: Output[] = [];
  if (profile === 'fixture') files.push({
    path: settings.fixtureDir + '/api.ts', sources: [], dependencies: [], kind: 'FIXTURE', origin: 'DETERMINISTIC',
    status: 'CONVERTED', content: [
      'import { test as base, expect, type APIRequestContext } from "@playwright/test";',
      'export { expect };',
      'export const test = base.extend<{ api: APIRequestContext }>({',
      '  api: async ({ request }, use) => { await use(request); },',
      '});','',
    ].join('\n'),
  });
  if (profile === 'api-client') files.push({
    path: settings.clientDir + '/api.ts', sources: [], dependencies: [], kind: 'CLIENT', origin: 'DETERMINISTIC',
    status: 'CONVERTED', content: [
      'import type { APIRequestContext } from "@playwright/test";',
      'export function client(request: APIRequestContext) {',
      '  return {',
      ...['get','post','put','patch','delete'].map(m => '    ' + m + ': request.' + m + '.bind(request),'),
      '  };','}','',
    ].join('\n'),
  });
  return files;
}
