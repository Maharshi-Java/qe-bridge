import type { Dependency } from './dependencies.js';
import type { ProjectFile } from './project.js';
import type { Facts } from './facts.js';

// Each traversal visits each imported vertex at most once (512 inventory entries).
function traverse(start: string, links: Map<string, Set<string>>) {
  const previous = new Map<string, string>();
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    for (const next of links.get(queue[i])!) {
      if (previous.has(next)) continue;
      previous.set(next, queue[i]);
      if (next !== start) queue.push(next);
    }
  }
  return previous;
}

export function graph(files: ProjectFile[], edges: Dependency[], facts: Facts[]) {
  const ids = files.map(f => f.id);
  const direct = new Map(ids.map(id => [id, new Set<string>()]));
  const reverse = new Map(ids.map(id => [id, new Set<string>()]));
  const reasons = new Map<string, Set<string>>();
  function block(id: string, reason: string) {
    if (!reasons.has(id)) reasons.set(id, new Set());
    reasons.get(id)!.add(reason);
  }
  for (const f of files) if (f.status === 'PARSE_FAILED') block(f.id, f.status);
  for (const f of facts) if (f.dataStatus && f.dataStatus !== 'VALID') block(f.path, 'INVALID_DATA');
  for (const edge of edges) {
    if (edge.status !== 'RESOLVED' || !edge.targetId) {
      block(edge.sourceId, edge.status);
      continue;
    }
    direct.get(edge.sourceId)!.add(edge.targetId);
    reverse.get(edge.targetId)!.add(edge.sourceId);
  }
  const reach = new Map(ids.map(id => [id, traverse(id, direct)]));
  const groups = new Map<string, number>();
  const cycles: { members: string[]; path: string[] }[] = [];
  for (const id of ids) {
    const prev = reach.get(id)!;
    if (!prev.has(id) || groups.has(id)) continue;
    const members = ids.filter(other => prev.has(other) && reach.get(other)!.has(id));
    const path = [id];
    let cursor = prev.get(id)!;
    while (cursor !== id) {
      path.push(cursor);
      cursor = prev.get(cursor)!;
    }
    for (const member of members) {
      groups.set(member, cycles.length);
      block(member, 'CIRCULAR');
    }
    cycles.push({ members, path: [...path, id].reverse() });
  }
  for (const edge of edges) {
    edge.circular = !!edge.targetId && edge.status === 'RESOLVED' && groups.has(edge.sourceId)
      && groups.get(edge.sourceId) === groups.get(edge.targetId);
  }
  const pending = [...reasons.keys()];
  for (let i = 0; i < pending.length; i++) {
    for (const parent of reverse.get(pending[i])!) {
      if (reasons.has(parent)) continue;
      block(parent, 'BLOCKED_DEPENDENCY');
      pending.push(parent);
    }
  }
  const ready = new Set(ids.filter(id => !reasons.has(id)));
  const layers: string[][] = [];
  while (ready.size) {
    const layer = [...ready].filter(id => [...direct.get(id)!].every(target => !ready.has(target)));
    if (!layer.length) throw new Error('Inconsistent dependency graph');
    layer.forEach(id => ready.delete(id));
    layers.push(layer);
  }
  const shared = files.filter(f => reverse.get(f.id)!.size > 1).map(f => f.id);
  const sharedHelpers = shared.filter(id => files.some(f => f.id === id && ['FEATURE','HELPER'].includes(f.classification)));
  const nodes = files.map(f => ({ id: f.id, kind: f.classification, direct: [...direct.get(f.id)!],
    reverse: [...reverse.get(f.id)!], transitive: [...reach.get(f.id)!.keys()].filter(p => p !== f.id) }));
  return { nodes, edges, unresolvedNodes: edges.filter(e => e.status !== 'RESOLVED').map(e => ({ id: e.to, status: e.status })),
    cycles, shared, sharedHelpers, layers, migrationOrder: layers.flat(),
    blocked: ids.filter(id => reasons.has(id)).map(id => ({ id, reasons: [...reasons.get(id)!] })) };
}
