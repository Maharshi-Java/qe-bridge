import { useState } from 'react';
import type { ProjectResponse } from '../../backend/src/project';

type Report = NonNullable<ProjectResponse['project']['dependencies']>;
interface Props { report: Report; go: (path: string, line?: number) => void }

export function Dependencies({ report, go }: Props) {
  const { graph, summary } = report;
  const [filter, setFilter] = useState('ALL');
  const [active, setActive] = useState('');
  const [limit, setLimit] = useState(100);
  const node = graph.nodes.find(n => n.id === active);
  const facts = report.facts.find(f => f.path === active);
  const edges = graph.edges.filter(e => (!active || e.sourceId === active) &&
    (filter === 'ALL' || (filter === 'UNRESOLVED' ? e.status !== 'RESOLVED' : e.status === filter)));
  function focus(path: string) {
    setActive(path);
    setFilter('ALL');
    setLimit(100);
  }
  const links = (paths: string[]) => paths.length ? paths.map(path =>
    <button key={path} className="link" onClick={() => focus(path)}>{path}</button>) : 'None';
  return <section className="dependencies review" aria-label="Dependencies">
    <h3>Dependencies</h3>
    <p>Static file matches only. Review behavior, runtime configuration and calling context separately.</p>
    <div className="counts">{Object.entries(summary).map(([key, value]) =>
      <span key={key}>{key.replace(/[A-Z]/g, m => ' ' + m.toLowerCase())} <b>{value}</b></span>)}</div>
    {graph.cycles.map(c => <p className="banner error" key={c.members[0]}>Circular dependency · {c.path.join(' → ')}
      <span>Group members {links(c.members)}</span></p>)}
    <details><summary>Recommended migration order · {graph.migrationOrder.length} files</summary>
      <p>Review dependencies first. Files in each group can be planned together. Source execution order stays unchanged.</p>
      <ol>{graph.layers.map(layer => <li key={layer[0]}>{links(layer)}</li>)}</ol>
      {graph.blocked.map(b => <div key={b.id}>{links([b.id])} · Blocked · {b.reasons.join(', ')}</div>)}
    </details>
    <div>Shared helpers · {links(graph.sharedHelpers)}</div>
    <div className="toolbar">
      <label>Source file <select value={active} onChange={e => focus(e.target.value)}>
        <option value="">All files</option>{graph.nodes.map(n => <option key={n.id}>{n.id}</option>)}
      </select></label>
      <label>Resolution <select value={filter} onChange={e => { setFilter(e.target.value); setLimit(100); }}>
        {['ALL','RESOLVED','UNRESOLVED','MISSING','AMBIGUOUS','DYNAMIC_UNRESOLVED','SECURITY_BLOCKED','UNSUPPORTED']
          .map(v => <option key={v}>{v}</option>)}
      </select></label>
    </div>
    {node && <div>
      <div>Direct · {links(node.direct)}</div>
      <div>Reachable · {links(node.transitive)}</div>
      <div>Used by · {links(node.reverse)}</div>
      {facts && <details><summary>Declarations and file checks</summary>
        {facts.dataStatus && <p>Data structure · {facts.dataStatus}</p>}
        {facts.warnings.map((w,i) => <p key={i}>{w}</p>)}
        {facts.declarations.map((d,i) => <div key={i}>{d.name}({d.parameters.join(', ')}) L{d.line}</div>)}
        {facts.bindings.map((b,i) => <div key={i}>{b.name} · {b.manual ? 'Manual mapping' : String(b.literal)}</div>)}
        {facts.environment.length > 0 && <p>Environment · {facts.environment.join(', ')}</p>}
        {facts.resourceRoots.length > 0 && <p>Resource roots · {facts.resourceRoots.join(', ')}</p>}
      </details>}
    </div>}
    <div className="candidates">{edges.slice(0, limit).map(e => <div key={e.id}>
      <button className="link" onClick={() => go(e.sourceId, e.line)}>{e.sourcePath} L{e.line}</button>
      <b>{e.operation} · {e.type} · {e.scope}</b>
      <strong>{e.status}</strong>
      {e.targetPath && <button className="link" onClick={() => go(e.targetPath!, e.targetLine)}>Open {e.targetPath}{e.tag}</button>}
      <div><code>{e.syntax}</code></div>
      {e.status !== 'RESOLVED' && <span>{e.reason} {links(e.alternatives)}</span>}
      {e.status === 'RESOLVED' && <small>{e.warnings.join(' ')}</small>}
    </div>)}
    {!edges.length && <p>No matching dependencies.</p>}
    {limit < edges.length && <button onClick={() => setLimit(limit + 100)}>Show more references</button>}</div>
  </section>;
}
