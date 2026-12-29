import { excluded } from './project-policy.js';
import type { ProjectFile } from './project.js';
import { candidates, type Candidate } from './references.js';
import { inspectFile, type Facts } from './facts.js';
import { graph } from './graph.js';
import { bound } from './archive.js';

type Status = 'RESOLVED' | 'MISSING' | 'AMBIGUOUS' | 'DYNAMIC_UNRESOLVED' | 'UNSUPPORTED' | 'SECURITY_BLOCKED';
type Kind = 'FEATURE_CALL' | 'FEATURE_CALL_ONCE' | 'GLOBAL_CALL_SINGLE' | 'AUTHENTICATION_HELPER'
  | 'JAVASCRIPT_HELPER' | 'JAVA_HELPER' | 'CONFIGURATION' | 'JSON_DATA' | 'CSV_DATA'
  | 'XML_DATA' | 'OTHER_RESOURCE' | 'UNKNOWN';
export interface Dependency extends Omit<Candidate, 'value' | 'unsupported'> {
  id: string; revision: string; type: Kind; scope: string; status: Status; reason: string;
  to: string; targetId?: string; targetPath?: string; tag?: string; targetScenarioId?: string;
  suggestedPaths?:string[]; targetLine?: number; warnings: string[]; circular: boolean; alternatives: string[];
  static: boolean; behavior: 'UNVERIFIED';
}

function kind(ref: Candidate, path: string, file?: ProjectFile): Kind {
  if (ref.operation === 'CALL_ONCE') return 'FEATURE_CALL_ONCE';
  if (ref.operation === 'CALL_SINGLE') return 'GLOBAL_CALL_SINGLE';
  if (ref.operation === 'JAVA_TYPE' || /\.java$/i.test(path)) return 'JAVA_HELPER';
  if (ref.authentication && /\.(?:feature|m?js)$/i.test(path)) return 'AUTHENTICATION_HELPER';
  if (file?.classification === 'CONFIGURATION' || /\.(?:properties|ya?ml)$/i.test(path)) return 'CONFIGURATION';
  if (/\.m?js$/i.test(path)) return 'JAVASCRIPT_HELPER';
  if (/\.json$/i.test(path)) return 'JSON_DATA';
  if (/\.csv$/i.test(path)) return 'CSV_DATA';
  if (/\.xml$/i.test(path)) return 'XML_DATA';
  if (/\.feature$/i.test(path) || ['CALL','KARATE_CALL'].includes(ref.operation)) return 'FEATURE_CALL';
  return path ? 'OTHER_RESOURCE' : 'UNKNOWN';
}

function roots(files: ProjectFile[], facts: Facts[]) {
  const set = new Set(facts.flatMap(f => f.resourceRoots));
  for (const file of files) {
    const root = /^((?:.*\/)?src\/test\/(?:resources|java))\//.exec(file.path);
    if (root) set.add(root[1]);
    if (file.classification === 'BUILD_CONFIGURATION') {
      const dir = file.path.slice(0, file.path.lastIndexOf('/') + 1);
      set.add(dir + 'src/test/resources');
    }
  }
  if (!set.size) set.add('');
  bound(set.size, 512);
  return [...set].sort();
}

function join(base: string, path: string) {
  const parts = base ? base.split('/') : [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/').normalize('NFC');
}

function resolve(ref: Candidate, revision: string, id: string, files: Map<string, ProjectFile>,
  resources: string[], classes: Map<string, string[]>, callers: string[] = []): Dependency {
  const java = ref.operation === 'JAVA_TYPE';
  const raw = ref.value ?? '';
  const prefix = /^(classpath:|this:|file:)/.exec(raw)?.[0] ?? '';
  const scope = java ? 'JAVA' : prefix === 'classpath:' ? 'CLASSPATH' : prefix === 'this:' ? 'THIS'
    : prefix === 'file:' ? 'PROJECT' : 'RELATIVE';
  const selector = /(\.feature)(@[\w.-]+)$/.exec(raw);
  const path = raw.slice(prefix.length, selector ? -selector[2].length : undefined);
  const edge: Dependency = {
    id, revision, sourceId: ref.sourceId, sourcePath: ref.sourcePath, line: ref.line, stepId: ref.stepId,
    scenarioId: ref.scenarioId, syntax: ref.syntax, operation: ref.operation, authentication: ref.authentication,
    type: kind(ref, path), scope, status: 'MISSING', reason: '', to: 'unresolved:' + id,
    tag: selector?.[2], warnings: [], alternatives: [], circular: false, static: !!raw, behavior: 'UNVERIFIED',
  };
  function stop(status: Status, reason: string) {
    if (status === 'SECURITY_BLOCKED' || status === 'UNSUPPORTED' && !ref.value) {
      edge.syntax = '[REDACTED]';
      delete edge.tag;
    }
    edge.status = status;
    edge.reason = reason;
    edge.warnings.push(reason);
    return edge;
  }
  if (!raw && /['"](?:file:|classpath:|this:)?(?:[a-z]:|\/|\\|https?:)/i.test(ref.syntax)) {
    return stop('SECURITY_BLOCKED', 'Unsafe dynamic path');
  }
  if (ref.unsupported) return stop('UNSUPPORTED', 'Incomplete or unsupported invocation');
  if (!raw) {
    if (/['"`]/.test(edge.syntax)) edge.syntax = ref.operation + '([dynamic])';
    return stop('DYNAMIC_UNRESOLVED', 'Requires runtime expression or unknown variable');
  }
  if (!path || path !== path.trim() || path.startsWith('/') || /[:\\%]/.test(path) || Array.from(path).some(c => c < ' ') || path.length > 512 || excluded(path)) {
    return stop('SECURITY_BLOCKED', 'Unsafe or excluded resource');
  }
  if (/[?*]|\.feature@/.test(path)) return stop('UNSUPPORTED', 'Unsupported selector or resource expression');
  const paths=new Set<string>();
  let matches: string[] = [];
  if (java) {
    if (!/^[\w$]+(?:\.[\w$]+)*$/.test(path)) return stop('UNSUPPORTED', 'Unsupported Java class name');
    matches = classes.get(path) ?? [];
  } else {
    const base = scope === 'PROJECT' ? '' : ref.sourcePath.split('/').slice(0, -1).join('/');
    if (scope === 'RELATIVE') edge.warnings.push('Source-relative estimate. Verify the calling feature context.');
    if (scope === 'CLASSPATH' && path.split('/').includes('..')) return stop('SECURITY_BLOCKED', 'Classpath escape');
    const bases = scope === 'CLASSPATH' ? resources : scope === 'RELATIVE' ? [base, ...callers] : [base];
    for (const root of bases) {
      const candidate = join(root, path);
      if (!candidate || excluded(candidate)) return stop('SECURITY_BLOCKED', 'Outside project or excluded resource');
      paths.add(candidate);
      if (files.has(candidate)) matches.push(candidate);
    }
  }
  matches = [...new Set(matches)];
  if (matches.some(p => files.get(p)?.classification === 'EXCLUDED')) return stop('SECURITY_BLOCKED', 'Target quarantined or excluded');
  if (!matches.length) {
    if(paths.size && paths.size<=32) edge.suggestedPaths=[...paths];
    return stop('MISSING', 'No matching imported resource');
  }
  if (matches.length > 1) {
    edge.alternatives = matches;
    return stop('AMBIGUOUS', 'Multiple resource roots, caller contexts or declarations match');
  }
  const target = files.get(matches[0])!;
  if (target.source === undefined) return stop('UNSUPPORTED', 'Target format not supported');
  edge.type = kind(ref, path, target);
  edge.targetPath = target.path;
  edge.targetId = target.id;
  edge.targetLine = target.feature?.line ?? 1;
  const auth = target.feature?.tags.some(t => ['@auth','@authentication'].includes(t.name));
  if (auth || edge.authentication) {
    edge.authentication = true;
    if (edge.type === 'FEATURE_CALL') edge.type = 'AUTHENTICATION_HELPER';
  }
  if (edge.tag) {
    if (!target.feature) return stop('UNSUPPORTED', 'Cannot inspect target scenario');
    const selected = target.feature.scenarios.filter(s => [...target.feature!.tags, ...s.tags].some(t => t.name === edge.tag));
    if (!selected.length) return stop('MISSING', 'Scenario tag not found');
    if (selected.length > 1) return stop('AMBIGUOUS', 'Multiple scenarios match tag');
    edge.targetScenarioId = selected[0].scenarioId;
    edge.targetLine = selected[0].line;
  }
  if (target.status === 'PARSE_FAILED') edge.warnings.push('Target failed parsing');
  if (target.classification === 'HELPER') edge.warnings.push('Declarations only. Manual behavior mapping required.');
  edge.status = 'RESOLVED';
  edge.to = target.id;
  edge.reason = 'Unique imported target';
  return edge;
}

export function dependencies(inventory: ProjectFile[], revision: string) {
  const files = inventory.filter(f => f.source !== undefined);
  const facts = files.map(inspectFile);
  const resources = roots(files, facts);
  const classes = new Map<string, string[]>();
  for (const f of facts) for (const name of f.classes) {
    if (!classes.has(name)) classes.set(name, []);
    classes.get(name)!.push(f.path);
  }
  const refs: Candidate[] = [];
  files.forEach((f,i)=>{
    const start=refs.length;
    candidates(f,refs);
    // java.lang.System is a JVM built-in recorded in configuration facts, not an imported Java helper.
    for(let j=refs.length-1;j>=start;j--){
      const ref=refs[j];
      if(ref.operation==='JAVA_TYPE' && ref.value==='java.util.UUID' && f.feature?.background?.steps.some(s=>s.line===ref.line && /^def UUID = Java\.type\(['"]java\.util\.UUID['"]\)$/.test(s.text))) refs.splice(j,1);
    }
    const declaration=facts[i].systemDeclaration;
    if(declaration) {
      const index=refs.findIndex((r,j)=>j>=start && r.line===declaration && r.operation==='JAVA_TYPE' && r.value==='java.lang.System');
      if(index>=0) refs.splice(index,1);
    }
  });
  const configs=inventory.filter(f=>/(?:^|\/)karate-(?:base|config(?:-[\w.-]+)?)\.js$/i.test(f.path));
  const configurationInputs=configs.length===1 ? facts.find(f=>f.path===configs[0].path)?.returnedEnvironment??[] : [];
  const byPath = new Map(inventory.map(f => [f.path, f]));
  bound(refs.filter(r => r.value?.startsWith('classpath:')).length * resources.length, 100000);
  const offsets = new Map<string, number>();
  let alternatives = 0;
  const edges = refs.map(r => {
    const key = r.sourceId + ':' + r.line;
    const offset = offsets.get(key) ?? 0;
    offsets.set(key, offset + 1);
    const edge = resolve(r, revision, key + ':' + offset, byPath, resources, classes);
    bound(alternatives += edge.alternatives.length+(edge.suggestedPaths?.length??0), 20000);
    return edge;
  });
  // Plain reads in a called resource can depend on the entry feature.
  // Carry possible caller directories without changing explicit this: paths.
  const contexts = new Map(files.map(f => [f.id, new Set([f.path.split('/').slice(0,-1).join('/')])]));
  const children = new Map(files.map(f => [f.id, new Set<string>()]));
  for (const e of edges) {
    if (e.status === 'RESOLVED' && e.targetId && /\.(?:feature|m?js)$/i.test(e.targetId)) {
      children.get(e.sourceId)!.add(e.targetId);
    }
  }
  for (const [source, dirs] of contexts) {
    const queue = [source], visited = new Set(queue);
    const dir = dirs.values().next().value!;
    for (let i = 0; i < queue.length; i++) {
      for (const child of children.get(queue[i])!) {
        if (visited.has(child)) continue;
        contexts.get(child)!.add(dir);
        visited.add(child);
        queue.push(child);
      }
    }
  }
  let checks = 0;
  edges.forEach((edge, i) => {
    const contextsForFile = contexts.get(edge.sourceId)!;
    if (edge.scope !== 'RELATIVE' || !edge.static || contextsForFile.size < 2) return;
    bound(checks += contextsForFile.size, 100000);
    const updated = resolve(refs[i], revision, edge.id, byPath, resources, classes, [...contextsForFile]);
    bound(alternatives += updated.alternatives.length+(updated.suggestedPaths?.length??0), 20000);
    edges[i] = updated;
  });
  const result = graph(files, edges, facts);
  const blocked = new Set(result.blocked.map(b => b.id));
  for (const f of files) {
    if (blocked.has(f.id) && f.complexity && f.complexity !== 'UNKNOWN') f.complexity = 'HIGH';
    else if (f.complexity === 'LOW' && result.nodes.some(n => n.id === f.id && n.direct.length)) f.complexity = 'MEDIUM';
  }
  const count = (status: Status) => edges.filter(e => e.status === status).length;
  return {
    revision, resourceRoots: resources, facts, configurationInputs, graph: result,
    resolved: edges.filter(e => e.status === 'RESOLVED').map(e => e.id),
    unresolved: edges.filter(e => e.status !== 'RESOLVED').map(e => e.id),
    summary: { total: edges.length, resolved: count('RESOLVED'), missing: count('MISSING'), ambiguous: count('AMBIGUOUS'),
      dynamic: count('DYNAMIC_UNRESOLVED'), unsupported: count('UNSUPPORTED'), securityBlocked: count('SECURITY_BLOCKED'),
      cycleGroups: result.cycles.length, sharedHelpers: result.sharedHelpers.length, blockedFiles: blocked.size },
    securityFindings: edges.filter(e => e.status === 'SECURITY_BLOCKED').map(e => ({ id: e.id, line: e.line, redacted: '[REDACTED]' })),
  };
}
