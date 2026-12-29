import {admission,type Recovery,type Remediation} from './parameterize.js';
import { dependencies } from './dependencies.js';
import { describeFindings, type DetailedFinding } from './security-findings.js';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { identifyFeature, parseKarate, scanSecrets, type Step } from '@qe-bridge/conversion-core';
import { RequestError } from './contracts.js';
import { excluded, projectLimits as cap } from './project-policy.js';
import { bound, unzip, type Entry } from './archive.js';

const quarantineKey=randomBytes(32);
function requireShape(ok: unknown): asserts ok {
  if (!ok) throw new RequestError('INVALID_SCHEMA');
}
function decode(data: unknown, max: number) {
  requireShape(typeof data === 'string');
  bound(data.length, 4 * Math.ceil(max / 3));
  const bytes = Buffer.from(data, 'base64');
  bound(bytes.length, max);
  requireShape(bytes.toString('base64') === data);
  return bytes;
}
export function safePath(path: string, limit = 240) {
  bound(path.length, 1024);
  const normalized = path.normalize('NFC');
  const parts = normalized.split('/');
  if (normalized.length > limit || parts.length > 24 || scanSecrets(normalized).length ||
    parts.some(part => !/^[\p{L}\p{N}\p{M}_. @()+-]+$/u.test(part) || /^[ ]|[. ]$/.test(part)
      || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i.test(part))) throw new RequestError('UNSAFE_PATH');
  return normalized;
}

function entries(input: Record<string, unknown>): Entry[] {
  const {additions,mappings,...base}=input;
  const files=readEntries(base);
  if(additions!==undefined){
    requireShape(Array.isArray(additions) && additions.length>0);
    bound(files.length+additions.length,cap.entries);
    files.push(...readEntries({name:input.name,files:additions}));
  }
  if(mappings!==undefined){
    requireShape(Array.isArray(mappings) && mappings.length<=128 &&
      mappings.every(key=>typeof key==='string' && /^TEST_INPUT_[A-F0-9]{16}$/.test(key)) &&
      new Set(mappings).size===mappings.length);
  }
  return files;
}

// Offer only external string expectations. Never shadow a feature declaration.
function expectations(file:ProjectFile){
  const feature=file.feature;
  if(!feature) return [];
  const steps=[...(feature.background?.steps??[]),...feature.scenarios.flatMap(s=>s.steps)];
  const defined=new Set(steps.map(s=>/^def\s+(\w+)/.exec(s.text)?.[1]));
  for(const scenario of feature.scenarios) for(const examples of scenario.examples)
    for(const key of examples.header?.cells??[]) defined.add(key);
  const result=new Map<string,{path:string;name:string;line:number;variable:string}>();
  for(const step of steps){
    const name=/^(?:assert|match)\s+response(?:\.\w+)+\s*==\s*([a-zA-Z_]\w{0,63})$/.exec(step.text)?.[1];
    if(!name || defined.has(name) || /^(?:true|false|null|undefined|response\w*|karate|NaN|Infinity|__\w+)$/.test(name)
      || name in Object.prototype || result.has(name)) continue;
    const suffix=createHash('sha256').update(JSON.stringify([file.path,name])).digest('hex').slice(0,16).toUpperCase();
    result.set(name,{path:file.path,name,line:step.line,variable:'TEST_INPUT_'+suffix});
  }
  return [...result.values()];
}

function readEntries(input: Record<string, unknown>): Entry[] {
  requireShape('parameterize' in input ? typeof input.parameterize==='boolean' && Object.keys(input).length===3 : Object.keys(input).length===2);
  if ('zip' in input) return unzip(decode(input.zip, cap.archive));
  requireShape(Array.isArray(input.files) && input.files.length);
  bound(input.files.length, cap.entries);
  return input.files.map(f => {
    requireShape(f && typeof f.path === 'string' && Object.keys(f).length === 2);
    const path = safePath(f.path);
    if ('size' in f) {
      requireShape(excluded(path) && Number.isSafeInteger(f.size) && f.size >= 0);
      return { path, size: f.size };
    }
    const bytes = decode(f.data, cap.file);
    return { path, bytes, size: bytes.length };
  });
}

function classify(path: string, text: string) {
  const name = path.toLowerCase().split('/').pop()!;
  if (/\.feature$/.test(name)) return 'FEATURE';
  if (/^(pom\.xml|build\.gradle(?:\.kts)?)$/.test(name)) return 'BUILD_CONFIGURATION';
  if (/^karate-config(?:-[\w.-]+)?\.js$|^karate-base\.js$|\.(properties|ya?ml)$/.test(name)) return 'CONFIGURATION';
  if (/\.(java|kt)$/.test(name) && (/runner\./.test(name) || /@Karate\.Test|@RunWith\(Karate|Runner\.path|Karate\.run/.test(text))) return 'RUNNER';
  if (/\.(js|java|mjs)$/.test(name)) return 'HELPER';
  if (/\.(json|xml|csv)$/.test(name)) return 'TEST_DATA';
  return 'UNSUPPORTED';
}

const patterns = {
  CALL_ONCE: /\bcallonce\s+read\s*\(/,
  CALL: /\bcall\s+read\s*\(/,
  KARATE_CALL: /\bkarate\.call\s*\(/,
  CALL_SINGLE: /\bkarate\.callSingle\s*\(/,
  READ: /\bread\s*\(/,
  CLASSPATH: /classpath:/,
  JAVA: /\bJava\.type\s*\(|\bjava\./,
  CONFIGURATION: /\b(?:configure|config\.|karate\.(?:env|properties|configure|systemProperties)|System\.getenv)\b/i,
  HELPER: /\b(?:call(?:once)?\s+(?!read\b)|[\w.-]+\.js\b|helpers?\.)/i,
  AUTHENTICATION: /(?:login|sign[-_]?in|oauth|auth(?:entication)?)[\w.-]*\.(?:feature|js)|\b(?:login|auth)\s*\(/i,
  JAVASCRIPT: /\b(?:function|eval|script)\b|=>|#\?|\b(?:def\s+\w+\s*=\s*)?(?!read\b|call\b)\w+(?:\.\w+)*\s*\(/,
};
type Category = keyof typeof patterns;
interface Reference { path: string; line: number; category: Category; syntax: string }
type Complexity = 'LOW' | 'MEDIUM' | 'HIGH' | 'UNKNOWN';
export interface ProjectFile {
  path: string; id: string; size: number; classification: ReturnType<typeof classify> | 'EXCLUDED';
  status: 'IMPORTED' | 'ANALYZED' | 'EXCLUDED' | 'UNSUPPORTED' | 'SECURITY_BLOCKED' | 'PARSE_FAILED';
  migrationState?:'SAFE'|'QUARANTINED'|'DEPENDENCY_BLOCKED'|'UNSUPPORTED'|'PARSE_FAILED'|'CONVERTIBLE'|'EXCLUDED';
  blockedBy?:string[];
  recovery?:Recovery;
  securityFindingCount?:number; remediations?:Remediation[]; source?: string; warning?: string; securityFindings: DetailedFinding[];
  feature?: ReturnType<typeof identifyFeature>;
  errors?: { line: number; column: number; code: string }[];
  complexity?: Complexity;
  syntax?: { line: number; command: string; support: 'SUPPORTED' | 'REVIEW' | 'UNSUPPORTED' }[];
}

// Recognize conservative syntax families without rendering TypeScript or evaluating expressions.
function support(s: Step): 'SUPPORTED' | 'REVIEW' | 'UNSUPPORTED' {
  if (!s.table && ['params','form field','print'].includes(s.command)) return 'REVIEW';
  if (!s.table && /^(?:configure\s+headers\s*=|set\s+request\.)/.test(s.text)) return 'REVIEW';
  if (s.table || !['url','path','param','header','headers','request','method','def','match','assert','status'].includes(s.command)) return 'UNSUPPORTED';
  if (s.command === 'headers') return 'REVIEW';
  if (s.command==='assert' && /^assert\s+response(?:\.\w+|\[\d+\])*\s*(?:>=|<=|>|<)\s*-?\d+(?:\.\d+)?$/.test(s.text)) return 'SUPPORTED';
  if (s.command === 'method') return /^method\s+(get|post|put|patch|delete)$/i.test(s.text) ? 'SUPPORTED' : 'UNSUPPORTED';
  if (s.command === 'status') return /^status\s+\d{3}$/.test(s.text) ? 'SUPPORTED' : 'REVIEW';
  if (/\b(?:call|callonce|read|function|Java|eval)\b|#\?|\[\*]|!=|=>/.test(s.text)) return 'UNSUPPORTED';
  if (s.docString || /[(<>{}]/.test(s.text)) return 'REVIEW';
  if (s.command === 'match' || s.command === 'assert') {
    return / (?:==|contains) (?:\d+|true|false|null|['"](?:#(?:string|number|boolean|null)|[^#'"]*)['"])$/.test(s.text)
      ? 'SUPPORTED' : 'REVIEW';
  }
  return /(?:['"]|\d)$/.test(s.text) ? 'SUPPORTED' : 'REVIEW';
}

function analyzeFile(file: ProjectFile, references: Reference[]) {
  const source = file.source!;
  const start = references.length;
  if (['FEATURE','CONFIGURATION','HELPER','RUNNER'].includes(file.classification)) {
    source.split(/\r\n?|\n/).forEach((line, i) => {
      if (/^\s*(?:#|\/\/)/.test(line)) return;
      for (const category of Object.keys(patterns) as Category[]) {
        if (patterns[category].test(line)) {
          bound(references.length + 1, 5000);
          references.push({ path: file.path, line: i + 1, syntax: line.trim(), category });
        }
      }
    });
  }
  file.status = 'ANALYZED';
  if (file.classification !== 'FEATURE') return;
  const parsed = parseKarate(source);
  if (!parsed.ok) {
    file.status = 'PARSE_FAILED';
    file.complexity = 'UNKNOWN';
    file.errors = parsed.errors.map(({ line, column, code }) => ({ line, column, code }));
    file.warning = 'Invalid Karate syntax';
    return;
  }
  const feature = file.feature = identifyFeature(parsed.feature, file.path);
  const steps = [...(feature.background?.steps ?? []), ...feature.scenarios.flatMap(s => s.steps)];
  file.syntax = steps.map(s => ({ line: s.line, command: s.command, support: support(s) }));
  const refs = references.slice(start);
  const dynamic = [...feature.tags, ...feature.scenarios.flatMap(s => s.tags)]
    .some(t => /^@(setup|env|envnot|parallel|report)\b/.test(t.name));
  const high = dynamic || refs.some(r => ['JAVA','JAVASCRIPT','AUTHENTICATION','CALL_SINGLE','CONFIGURATION'].includes(r.category))
    || file.syntax.some(s => s.support === 'UNSUPPORTED');
  const missingRows = feature.scenarios.some(s => s.kind === 'outline' &&
    (!s.examples.length || s.examples.some(e => !e.rows.length)));
  file.complexity = !feature.scenarios.length || missingRows ? 'UNKNOWN' : high ? 'HIGH'
    : refs.length || file.syntax.some(s => s.support === 'REVIEW') || feature.scenarios.some(s => s.kind === 'outline')
      ? 'MEDIUM' : 'LOW';
}

function inventory(files: ProjectFile[]) {
  const count = (type: ProjectFile['classification']) => files.filter(f => f.classification === type).length;
  let scenarios = 0, executions = 0, steps = 0, assertions = 0;
  for (const { feature } of files) {
    if (!feature) continue;
    scenarios += feature.scenarios.length;
    const background = feature.background?.steps ?? [];
    const checks = (list: Step[]) => list.filter(s => ['match','assert','status'].includes(s.command)).length;
    const base = checks(background);
    for (const s of feature.scenarios) {
      const n = s.kind === 'outline' ? s.examples.reduce((sum, e) => sum + e.rows.length, 0) : 1;
      executions += n;
      steps += n * (background.length + s.steps.length);
      assertions += n * (base + checks(s.steps));
    }
  }
  return {
    discovered: files.length, included: files.filter(f => f.source !== undefined).length,
    excluded: files.filter(f => f.status === 'EXCLUDED').length,
    blocked: files.filter(f => f.status === 'SECURITY_BLOCKED').length,
    unsupported: count('UNSUPPORTED'), features: count('FEATURE'), scenarios, executions, steps, assertions,
    configurations: count('CONFIGURATION'), helpers: count('HELPER'), testData: count('TEST_DATA'),
    runners: count('RUNNER'), builds: count('BUILD_CONFIGURATION'),
    parsingFailures: files.filter(f => f.status === 'PARSE_FAILED').length,
    manualReview: files.filter(f => f.complexity && f.complexity !== 'LOW').length,
  };
}

function inspect(entry: Entry,enable:boolean): ProjectFile {
  const { path, bytes, size } = entry;
  const file: ProjectFile = { path, id: path, size, classification: 'EXCLUDED', status: 'EXCLUDED', securityFindings: [] };
  const reason = excluded(path);
  if (reason) return { ...file, warning: reason };
  if (!bytes) throw new RequestError('INVALID_SCHEMA');
  let source: string;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    for (const c of source) {
      if (c < ' ' && !'\n\r\t'.includes(c)) throw new Error();
    }
    if (source.split(/\r\n?|\n/).some(l => l.length > 8192)) throw new Error();
  } catch {
    return { ...file, status: 'SECURITY_BLOCKED', warning: 'Binary, invalid UTF-8 or excessive line length' };
  }
  const safe=admission(path,source,enable);
  if(safe.source!==undefined) source=safe.source;
  const securityFindings=safe.findings;
  const sensitive = [
    /<(?:password|token|secret|apiKey)>/i, /(?:^|,)\s*(?:password|token|secret|apiKey)\s*(?:,|$)/i, /-----BEGIN .*CERTIFICATE-----/,
    /(?:password|token|secret|apiKey)["']?\s*[:=]\s*$/i,
  ];
  if (!securityFindings.length) {
    const line = source.split(/\r\n?|\n/).findIndex(text => sensitive.some(rule => rule.test(text)));
    if (line >= 0) securityFindings.push({ origin: 'INPUT', line: line + 1, category: 'CONFIGURED', redacted: '[REDACTED]' });
  }
  if (securityFindings.length) return { ...file, status: 'SECURITY_BLOCKED', securityFindingCount:securityFindings.length, recovery:safe.recovery,securityFindings: describeFindings(path,securityFindings,20,'unspecified','PROJECT'), warning: 'Sensitive content' };
  if(safe.items) file.remediations=safe.items;
  const classification = classify(path, source);
  if (classification === 'UNSUPPORTED') return { ...file, classification, status: 'UNSUPPORTED', warning: 'Unsupported file type' };
  return { ...file, classification, source, status: 'IMPORTED' };
}

export function project(input: unknown, analyze: boolean) {
  requireShape(input && typeof input === 'object' && 'name' in input && typeof input.name === 'string');
  const name = safePath(input.name);
  requireShape(!name.includes('/') && !excluded(name + '/root.feature'));
  const all = entries(input).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const seen = new Set<string>(), leaves = new Set<string>(), dirs = new Set<string>();
  const files: ProjectFile[] = [];
  const references: Reference[] = [];
  const hash = createHash('sha256');
  const enabled='parameterize' in input && input.parameterize===true;
  hash.update(JSON.stringify(['security-v3',name,enabled]));
  let total = 0, lines = 0;
  for (const entry of all) {
    const path = entry.path = safePath(entry.path);
    const key = path.toUpperCase().normalize('NFC');
    const parents = key.split('/');
    parents.pop();
    if (seen.has(key) || (!entry.directory && dirs.has(key))) throw new RequestError('DUPLICATE_PATH');
    seen.add(key);
    let parent = '';
    for (const part of parents) {
      parent = parent ? parent + '/' + part : part;
      if (leaves.has(parent)) throw new RequestError('DUPLICATE_PATH');
      dirs.add(parent);
    }
    if (entry.directory) continue;
    leaves.add(key);
    if (entry.bytes) bound(total += entry.size, cap.total);
    if ((entry.bytes && /\.(zip|zipx|tar|tgz|gz|bz2|rar|7z|xz|jar|war|ear|apk|docx|xlsx|pptx|zst)$/i.test(path)) ||
      /^(504b(?:0304|0506|0708)|1f8b|377abcaf271c|52617221|425a68|fd377a585a00|28b52ffd)/.test(entry.bytes?.subarray(0, 6).toString('hex') ?? '')
      || entry.bytes?.toString('ascii', 257, 262) === 'ustar') throw new RequestError('INVALID_ARCHIVE');
    const file = inspect(entry,enabled);
    hash.update(JSON.stringify([path, file.size, file.status, file.source]));
    // Bind same-sized replacements without publishing a guessable hash of a blocked value.
    if (entry.bytes && (file.remediations || file.status==="SECURITY_BLOCKED")) hash.update(createHmac("sha256",quarantineKey).update(entry.bytes).digest());
    if (file.source !== undefined) {
      bound(lines += file.source.split(/\r\n?|\n/).length, 30000);
      if (analyze) analyzeFile(file, references);
    }
    files.push(file);
  }
  requireShape(files.length);
  const mappings=('mappings' in input ? input.mappings as string[] : []);
  if(mappings.length) hash.update(JSON.stringify([...mappings].sort()));
  const revision = hash.digest('hex');
  const report = analyze ? dependencies(files, revision) : undefined;
  const bindings=new Set(files.flatMap(f=>f.remediations?.map(r=>r.binding)??[]));
  for(const input of report?.configurationInputs??[]) bindings.add(input.binding);
  const choices=files.flatMap(expectations).filter(c=>!bindings.has(c.name))
    .map(c=>({...c,selected:mappings.includes(c.variable)}));
  if(analyze) requireShape(choices.filter(c=>c.selected).length===mappings.length);
  if (report) {
    const hidden = new Set(report.graph.edges.filter(e => e.status === 'SECURITY_BLOCKED').map(e => e.sourceId + ':' + e.line));
    for (const ref of references) {
      if (hidden.has(ref.path + ':' + ref.line)) ref.syntax = '[REDACTED]';
    }
  }
  const blocked=new Map(report?.graph.blocked.map(b=>[b.id,b.reasons]));
  for(const file of files){
    file.blockedBy=blocked.get(file.id);
    file.migrationState=file.status==='SECURITY_BLOCKED'?'QUARANTINED':
      file.status==='PARSE_FAILED'||file.status==='EXCLUDED'||file.status==='UNSUPPORTED'?file.status:
      file.blockedBy?'DEPENDENCY_BLOCKED':report && file.feature?'CONVERTIBLE':'SAFE';
  }
  const summary = inventory(files);
  const complexity: Complexity = !analyze || !summary.features || summary.parsingFailures || summary.blocked
    || files.some(f => f.complexity === 'UNKNOWN') ? 'UNKNOWN'
    : report?.summary.blockedFiles || files.some(f => f.complexity === 'HIGH') || references.some(r =>
      ['JAVA','JAVASCRIPT','AUTHENTICATION','CALL_SINGLE','CONFIGURATION'].includes(r.category)) ? 'HIGH'
    : summary.manualReview || references.length || summary.helpers || summary.configurations || summary.unsupported ? 'MEDIUM' : 'LOW';
  return {
    projectId: createHash('sha256').update(name).digest('hex'), name, root: '.', revision, choices, dependencies: report,
    status: !analyze ? 'IMPORTED' : summary.parsingFailures || summary.blocked ? 'PARTIAL' : 'ANALYZED',
    complexity, files, references, summary,
    warnings: files.flatMap(f => f.warning ? [{ path: f.path, message: f.warning }] : []),
  } as const;
}
export type ProjectResponse = { ok: true; requestId: string; project: ReturnType<typeof project> };
