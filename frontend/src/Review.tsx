import type { AssertionReview, ConversionReport, DuplicateFinding } from '@qe-bridge/conversion-core';
import { currentResult, type DocumentState } from './api';
import type { Jump } from './Editor';
import { IssueGroups } from './IssueGroups';
import { Icon } from './Icons';

export const tabs = ['Summary', 'Assertions', 'Unresolved', 'Diagnostics'] as const;
export type Tab = typeof tabs[number];
interface Props {
  doc: DocumentState;
  tab: Tab;
  select: (tab: Tab) => void;
  jump: (target: Jump) => void;
  onReport: () => void;
}

const labels: Record<AssertionReview['classification'], string> = {
  MATCHED: 'Matched', PARTIALLY_CONVERTED: 'Partial', MISSING: 'Missing', UNSUPPORTED: 'Unsupported',
};
const plain = (s: string) => s.toLowerCase().replaceAll('_', ' ');
const origin = (s?: string) => s === 'DETERMINISTIC' ? 'Deterministic' : s === 'AI_ASSISTED' ? 'AI-assisted' : 'Unresolved';
const duplicateCount = (r: ConversionReport) => r.duplicates.definite.length + r.duplicates.potential.length;

function Summary({ doc, report }: { doc: DocumentState; report: ConversionReport }) {
  const p = report.parity;
  const linked=doc.inline?.candidate?.results.find(f=>f.source===doc.filename);
  const original = doc.converted?.report;
  const stats = [
    ['Scenarios', report.scenarios.total],
    ['Deterministic steps', (linked?.origins??original?.origins??[]).filter(o => o.origin === 'DETERMINISTIC').length],
    ['AI-assisted steps', original?.ai.accepted.length??0],
    ['Unresolved items', report.unresolvedItems.length],
    ['Assertions matched', `${p.matched} / ${p.total}`],
    ['Structural parity', p.structuralCoverage === null ? 'N/A' : (p.structuralCoverage * 100).toLocaleString('en-US', { maximumFractionDigits: 2 }) + '%'],
  ];
  const ts = report.typescript;
  return <>
    <dl className="metrics">{stats.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    <div className="checks">
      <strong className={ts.syntaxValid && ts.typeValid ? 'good' : 'warn'}>
        TypeScript {ts.syntaxValid && ts.typeValid ? 'passed' : !ts.typeChecked ? 'not type-checked' : 'failed'}
      </strong>
      <span>Semantics {plain(p.semanticVerification)}</span>
      <span>{p.missing} missing</span><span>{p.partial} partial</span><span>{p.unsupported} unsupported</span>
      <span>{duplicateCount(report)} duplicate findings</span>
    </div>
  </>;
}

export function Review({ doc, tab, select, jump, onReport }: Props) {
  const result = currentResult(doc);
  const linked=doc.inline?.candidate?.results.find(f=>f.source===doc.filename);
  const report = linked?.validation??result?.report;
  const original = linked?.mappings??doc.converted;
  const stepFor = (s: { stepId?: string; executionId?: string }) => original?.steps.find(
    t => t.stepId === s.stepId && t.executionId === s.executionId);
  const line = (side: Jump['side'], n: number) => n > 0
    ? <button className="link" onClick={() => jump({ side, line: n })}>L{n}</button> : 'Unavailable';
  const duplicates = report ? [...report.duplicates.definite, ...report.duplicates.potential] : [];
  const counts = [null, report?.parity.total, report?.unresolvedItems.length,
    report ? report.typescript.diagnostics.length + duplicates.length + (original?.warnings.length ?? 0) : null];
  function duplicate(d: DuplicateFinding, i: number) {
    return <li key={i}><span className="badge duplicate">{report?.duplicates.definite.includes(d) ? 'Duplicate' : 'Potential duplicate'}</span>
      {' '}Output {line('output', d.original.line)} and {line('output', d.repeated.line)} · request stage {d.stage}</li>;
  }
  return <section className="review" aria-label="Migration results">
    <div className="review-head">
      <div className="tabs">{tabs.map((name, i) =>
        <button key={name} aria-pressed={tab === name} disabled={!report && i > 0} onClick={() => select(name)}>
          {name}{counts[i] != null && <small>{counts[i]}</small>}
        </button>)}</div>
      <button className="text" disabled={!report} onClick={onReport}><Icon name="download"/>Report JSON</button>
    </div>
    {!report ? <div className="empty">{doc.edited ? 'Output changed. Revalidate to refresh the report.'
      : doc.parsed ? 'Source parsed. Convert to inspect the migration report.' : 'Convert a feature to review assertion mappings and unresolved steps.'}</div> : <>
      {tab === 'Summary' && <Summary doc={doc} report={report}/>}
      {tab === 'Assertions' && (report.assertions.length ? <div className="scroll"><table>
        <thead><tr><th>Karate assertion</th><th>Source</th><th>Generated</th><th>Status</th><th>Origin</th><th>Validation notes</th></tr></thead>
        <tbody>{report.assertions.map(a => {
          const step = stepFor(a);
          const finding = duplicates.find(d => d.executionId === a.executionId && d.stepIds.includes(a.stepId));
          const provenance = (linked?.origins??doc.converted?.report.origins)?.find(o => o.stepId === a.stepId && o.executionId === a.executionId);
          return <tr key={a.executionId + a.assertionId}>
            <td><code>{step ? step.keyword + ' ' + step.text : a.type}</code>
              {step && step.resolvedText !== step.text && <div>{step.resolvedText}</div>}</td>
            <td>{doc.filename} {line('source', a.sourceLine)}</td>
            <td>{a.generated.length ? a.generated.map(g => <span key={g.line + '-' + g.column}>{line('output', g.line)} </span>) : 'Unmapped'}</td>
            <td><span className={'badge ' + a.classification}>{labels[a.classification]}</span>
              {finding && <span className="badge duplicate">{report.duplicates.definite.includes(finding) ? 'Duplicate' : 'Potential duplicate'}</span>}</td>
            <td>{origin(provenance?.origin)}</td><td>{a.reason}
              {step?.blockedByLine && a.classification!=='MATCHED' && <div>Blocked by {line('source',step.blockedByLine)}</div>}
            </td>
          </tr>;
        })}</tbody></table></div> : <p className="empty">No assertions in this feature.</p>)}
      {tab === 'Unresolved' && (report.unresolvedItems.length ?
        <IssueGroups items={report.unresolvedItems} jump={n=>jump({side:'source',line:n})}
          title={item=>original?.scenarios.find(s=>s.executionId===item.executionId)?.title}
          decision={item=>{
            const ai=doc.converted?.report.ai;
            const rejected=ai?.rejected.find(r=>r.itemId===item.id ||
              (item.stepId && item.stepId===r.stepId && item.executionId===r.executionId));
            return {label:rejected?'AI rejected':ai?.attempted?'Remaining unresolved':'Deterministic unresolved',
              reason:rejected && plain(rejected.reason??'rejected')};
          }}/> : <p className="empty">No unresolved items.</p>)}
      {tab === 'Diagnostics' && <ul className="diagnostics">
        {!counts[3] && <li>No compiler diagnostics, conversion warnings or duplicates.</li>}
        {report.typescript.diagnostics.map((d, i) => <li key={i}>TS{d.code} {line('output', d.line)} {d.message}</li>)}
        {!!original?.warnings.length && <li>
          {!!report.unresolvedItems.length && <button onClick={()=>select('Unresolved')}>Review grouped findings</button>}
          <details open={!report.unresolvedItems.length}><summary>Conversion warnings ({original.warnings.length})</summary>
            <ul>{original.warnings.map((w,i)=><li key={i}>{plain(w.code)} {line('source',w.line)} <code>{w.text}</code></li>)}</ul>
          </details>
        </li>}
        {duplicates.map(duplicate)}
      </ul>}
    </>}
  </section>;
}
