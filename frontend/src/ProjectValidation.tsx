import { useState } from 'react';
import { SecurityFindings } from './SecurityFindings';
import { ProjectReview } from './ProjectReview';
import { api } from './api';
import type { Candidate } from '../../backend/src/convert-project';
import type { ProjectRequest } from '../../backend/src/project-policy';
import type { ProjectValidationReport, ValidationRequest } from '../../backend/src/validate-project';
import { revisionText } from '../../backend/src/revision';

type Row = {source?:string; path?:string; sourceLine?:number; line?:number; status:string; category:string;
  reason:string; scenario?:string; origin?:string; context?:string; generatedLines?:number[]; edited?:boolean};
type Props = {
  update:(next:Candidate)=>void; candidate:Candidate; busy:boolean; pack:()=>Promise<ProjectRequest>; setBusy:(value:string)=>void;
  setError:(value:string)=>void; go:(row:Row,output:boolean)=>void;
};
export function ProjectValidation({candidate,update,busy,pack,setBusy,setError,go}:Props) {
  const [original]=useState(candidate);
  const [last,setLast] = useState<{candidate:Candidate;report:ProjectValidationReport;input:ValidationRequest}>();
  const [tab,setTab] = useState('Files');
  const [filters,setFilters] = useState<Record<string,string>>({});
  const [limit,setLimit] = useState(100);
  const report = last?.candidate === candidate ? last.report : undefined;
  async function validate() {
    setBusy('Validating project');
    setError('');
    try {
      const {revision,profile,settings,provenance} = candidate;
      const files = candidate.files.map(({path,content}) => ({path,content}));
      const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(revisionText(revision,profile,settings,files)));
      const generatedRevision = Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
      const body: ValidationRequest = {project:await pack(),revision,profile,settings,provenance,files,generatedRevision};
      const res = await fetch(api + 'project/validate',{method:'POST',credentials:'omit',redirect:'error',cache:'no-store',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(120000)});
      const data = await res.json();
      if (!res.ok || data.report?.revision !== revision || data.report.generatedRevision !== generatedRevision) {
        setLast(undefined);
        setError(data.error?.code === 'STALE_PROJECT' ? 'Stale project. Import and convert again.' :
          'Validation rejected. Check file paths, security and project limits.');
        return;
      }
      setFilters({});
      setLast({candidate,report:data.report,input:body});
    } catch { setLast(undefined); setError('Project validation unavailable. Check the local backend and retry.'); }
    finally { setBusy(''); }
  }
  const tables:Record<string,Row[]> = report ? {
    Files:report.fileResults,Scenarios:report.scenarios.map(s=>({...s,category:'Scenario'})),
    Steps:report.steps.map(s=>({...s,category:s.command ?? 'Step'})),
    Assertions:report.assertions.map(s=>({...s,category:s.assertionType ?? 'Assertion'})),
    Requests:report.requests.map(s=>({...s,category:s.command ?? 'Request'})),
    Dependencies:report.dependencies.map(d=>({...d,category:d.operation,reason:[d.originalStatus,d.generated ?? d.target,d.reason].join(' · ')})),
    Configuration:report.configuration,
    TypeScript:report.typescript.diagnostics.map(d=>({...d,category:d.phase,status:'INVALID',reason:'TS'+d.code+' '+d.message})),
    Duplicates:report.duplicates,Unresolved:report.unresolvedItems,
  } : {};
  const rows = tables[tab] ?? [];
  const keys = ['source','path','scenario','status','origin','category'] as const;
  const visible = rows.filter(r=>keys.every(k=>!filters[k] || filters[k] === r[k]));
  return <section aria-label="Project validation" className="convert-panel">
    <div className="toolbar"><h3>Static validation</h3>
      <button className="primary" disabled={busy} onClick={validate}>{last ? 'Revalidate Project' : 'Validate Project'}</button>
      {last && !report && <strong role="status">Validation stale. Revalidate your edits.</strong>}
    </div>
    {report && <>
      {!!report.outputFindings?.length && <SecurityFindings items={report.outputFindings} limit={100}
        go={f=>go({path:f.filename,line:f.line,category:f.category,status:f.status,reason:f.reason},true)}/>}
      <p><b>{report.status.replaceAll('_',' ')}</b> · TypeScript {report.typescript.diagnostics.length ? 'failed' : 'passed'}
        {' · '}Runtime verification not performed. Manual review required.</p>
      <div className="counts">{Object.entries(report.metrics).map(([name,v])=>
        <span key={name}>{name} <b>{typeof v === 'object' ? v.coverage === null ? 'N/A' : v.matched+'/'+v.total : String(v)}</b></span>)}</div>
      <div className="toolbar">{Object.entries(tables).map(([name,list])=>
        <button key={name} aria-pressed={tab === name} onClick={()=>{setTab(name);setFilters({});setLimit(100);}}>{name} ({list.length})</button>)}</div>
      <div className="toolbar">{keys.map((k,i)=>{
        const label = ['Source file','Generated file','Scenario','Status','Origin','Category'][i];
        return <label key={k}>{label} <select value={filters[k] ?? ''} onChange={e=>setFilters({...filters,[k]:e.target.value})}>
          <option value="">All</option>{[...new Set(rows.map(r=>r[k]))].map(v=>v && <option key={v}>{v}</option>)}
        </select></label>;
      })}</div>
      <div style={{overflow:'auto',maxHeight:400}}><table><thead><tr><th>Source</th><th>Generated</th><th>Scenario</th>
        <th>Origin</th><th>Status</th><th>Finding</th></tr></thead><tbody>
        {visible.slice(0,limit).map((r,i)=><tr key={i}>
          <td>{r.source && <button className="link" onClick={()=>go(r,false)}>{r.source} {r.sourceLine && 'L'+r.sourceLine}</button>}</td>
          <td>{r.path && <button className="link" onClick={()=>go(r,true)}>{r.path} {r.line && 'L'+(r.generatedLines?.join(', ') || r.line)}</button>}</td>
          <td>{r.scenario}{r.context && r.context !== r.source && <details><summary>Invocation</summary>{r.context}</details>}</td>
          <td>{r.origin} {r.edited && 'Edited'}</td><td>{r.status}</td><td>{r.category} · {r.reason}</td></tr>)}
      </tbody></table>{!visible.length && <p>No matching records.</p>}
      {visible.length > limit && <button onClick={()=>setLimit(limit+100)}>Show more</button>}</div>
    </>}
    {last && <ProjectReview original={original} candidate={candidate} busy={busy} report={report} input={last.input}
      setBusy={setBusy} setError={setError} go={go} replace={(next,input,report)=>{
        update(next);
        setLast({candidate:next,input,report});
      }}/>}
  </section>;
}
