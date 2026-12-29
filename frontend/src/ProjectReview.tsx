import { lazy, Suspense, useState } from 'react';
import { ProjectExport } from './ProjectExport';
import { api, download } from './api';
import type { Candidate } from '../../backend/src/convert-project';
import type { Binding,ReviewResponse } from '../../backend/src/review';
import type { ReviewReport,Item,Decision } from '../../backend/src/review-items';
import type { ValidationRequest,ProjectValidationReport } from '../../backend/src/validate-project';

const Diff=lazy(()=>import('./ReviewDiff'));
type Props={
  original:Candidate; candidate:Candidate; busy:boolean; report?:ProjectValidationReport; input:ValidationRequest;
  setBusy:(s:string)=>void; setError:(s:string)=>void; go:(item:Item,output:boolean)=>void;
  replace:(next:Candidate,input:ValidationRequest,report:ProjectValidationReport)=>void;
};
function binding({session,version,validationId,revision,generatedRevision,profile}:ReviewReport):Binding {
  return {session,version,validationId,revision,generatedRevision,profile};
}
export function ProjectReview({original,candidate,busy,report,input,setBusy,setError,go,replace}:Props) {
  const [last,setLast]=useState<{value:ReviewReport;report:ProjectValidationReport}>();
  const [filter,setFilter]=useState('ALL');
  const [selected,select]=useState('');
  const [comment,setComment]=useState('');
  const [reason,setReason]=useState('');
  const [comparison,setComparison]=useState('none');
  const review=last && last.report===report ? last.value:undefined;
  const rows=review ? [...review.items,...review.history].filter(i=>filter==='ALL'||i.status===filter||
    (filter==='AI_MAPPING' && i.category===filter || filter==='REJECTED' && i.decision==='REJECTED')) : [];
  const key=(i:Item)=>i.fingerprint+'-'+i.status+'-'+(i.timestamp ?? '');
  const item=rows.find(i=>key(i)===selected) ?? rows[0];
  const baseline=original.files.find(f=>f.path===item?.path);
  const current=candidate.files.find(f=>f.path===item?.path);
  const result=original.results.find(r=>r.output===item?.path);
  const source=result?.mappings?.steps.find(s=>s.executionId===item?.executionId && s.stepId===item?.stepId);
  const deterministic=result?.deterministic?.generatedCode ?? baseline?.content;
  const aiLines=result?.origins?.find(o=>o.stepId===item?.stepId && o.executionId===item?.executionId)?.assistedLines;
  function reset(id='') {
    select(id);setReason('');setComment('');setComparison('none');
  }
  async function submit(action:'review'|'decision'|'complete',decision?:Decision) {
    if (!report) return;
    const mutation=decision==='REMOVE_SKIP'||(decision==='REJECTED' && item?.category==='AI_MAPPING');
    if (mutation && !window.confirm('Change this generated file and revalidate the project? Prior decisions become stale.')) return;
    setBusy('Checking review');setError('');
    try {
      const body=action==='review'? {input,validationId:report.validationId,previous:last && binding(last.value)}
        : {...binding(review!),input:mutation||action==='complete'?input:undefined,
          ...(decision && {itemId:item.id,fingerprint:item.fingerprint,decision,reason,comment})};
      const res=await fetch(api+'project/review'+(action==='review'?'':'/'+action),{
        method:'POST',credentials:'omit',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(body),signal:AbortSignal.timeout(120000)});
      if (!res.ok) {
        if (res.status===409) {setLast(undefined); setError('Review expired or conflicting edits detected. Revalidate and start again.');}
        else setError('Review action refused. Check blockers, decision details, security and size limits.');
        return;
      }
      const data:ReviewResponse=await res.json();
      const {update,review:value}=data;
      const latest=update?.report ?? report;
      if (value.validationId!==latest.validationId || value.revision!==candidate.revision) throw new Error();
      if (update) {
        const files=candidate.files.map(f=>f.path===update.file.path?{...f,content:update.file.content}:f);
        const change={generatedRevision:value.generatedRevision,provenance:update.provenance};
        replace({...candidate,...change,files},{...input,...change,files:files.map(({path,content})=>({path,content}))},latest);
      }
      setLast({value,report:latest});
      const pending=value.items.find(i=>i.status==='PENDING' && i.category!=='MIGRATION_SKIP');
      reset(pending ? key(pending) : '');
      if (update) setFilter('ALL');
    } catch {setError('Review unavailable. Revalidate before continuing.');}
    finally {setBusy('');}
  }
  const conflict=item?.category==='AI_MAPPING' && review?.manualFiles.includes(item.path);
  const editable=item?.status==='PENDING' && !review?.completed && !busy;
  return <><section aria-label="Project review" className="convert-panel">
    <div className="toolbar"><h3>Manual review</h3>
      {last && !review && <b>Review stale · NOT READY</b>}
      {!review && <button disabled={busy||!report} onClick={()=>submit('review')}>Start Review</button>}
      {review && <>
        <strong>{review.status.replaceAll('_',' ')} · {review.readiness.replaceAll('_',' ')}</strong>
        <button disabled={busy||!review.canComplete} onClick={()=>submit('complete')}>Complete Review</button>
        <button disabled={busy} onClick={()=>download('project.review.json',JSON.stringify(review,null,2))}>Download review JSON</button>
      </>}
    </div>
    {review && <>
      <p>{review.notice} Runtime verification not performed.</p>
      <div className="counts">{Object.entries(review.counts).map(([k,v])=><span key={k}>{k} <b>{v}</b></span>)}</div>
      {review.items.some(i=>i.severity==='BLOCKER'||i.status==='REJECTED'||i.status==='MANUAL_CORRECTION_REQUIRED'||i.category==='MIGRATION_SKIP') &&
        <details open><summary>Blocking reasons</summary>{review.items.filter(i=>i.severity==='BLOCKER'||i.status==='REJECTED'||
          i.status==='MANUAL_CORRECTION_REQUIRED'||i.category==='MIGRATION_SKIP').map(i=>
          <div key={i.id}>{i.category} · {i.source ?? i.path} · {i.decisionReason ?? i.reason}</div>)}</details>}
      <details><summary>Skipped executions ({review.skips.length})</summary>
        {review.skips.map(s=><p key={s.executionId}>{s.kind} · {s.path} {s.line && 'L'+s.line} · {s.reason}</p>)}</details>
      <div className="toolbar">
        <label>Review filter <select value={filter} onChange={e=>{setFilter(e.target.value);reset();}}>
          {['ALL','PENDING','AI_MAPPING','ACCEPTED','REJECTED','MANUAL_CORRECTION_REQUIRED','BLOCKED','STALE','RESOLVED'].map(v=>
            <option key={v}>{v}</option>)}</select></label>
        <label>Review item <select style={{maxWidth:'min(600px,70vw)'}} value={item ? key(item):''} onChange={e=>reset(e.target.value)}>
          {rows.map((i,index)=><option key={index} value={key(i)}>{i.category} · {i.status} · {i.source ?? i.path} {i.sourceLine && 'L'+i.sourceLine} {i.scenario}</option>)}
        </select></label>
      </div>
      {!item ? <p>No matching items.</p> : <>
        <p><b>{item.category} · {item.status}</b> · {item.origin} · {item.validationStatus} · {item.reason}</p>
        {item.assertionId && <code>{item.assertionId}</code>}
        {source && <pre>{source.keyword} {source.text} {source.docString?.content}</pre>}
        {item.category==='AI_MAPPING' && <><p>Original assisted statements</p>
          <pre>{aiLines?.map(n=>baseline?.content.split('\n')[n-1]).join('\n')}</pre></>}
        <div className="toolbar">
          {item.source && <button onClick={()=>go(item,false)}>Open source {item.sourceLine && 'L'+item.sourceLine}</button>}
          {current && <button onClick={()=>go(item,true)}>Open generated {item.line && 'L'+item.line}</button>}
          {current && baseline && <label>Compare code <select value={comparison} onChange={e=>setComparison(e.target.value)}>
            <option value="none">Choose comparison</option>
            <option value="current">Deterministic vs current</option>
            {result?.deterministic && <><option value="ai">Deterministic vs AI-assisted</option>
              <option value="manual">AI-assisted vs current</option></>}
          </select></label>}
        </div>
        {comparison!=='none' && current && baseline && <Suspense fallback="Loading comparison…">
          <Diff before={comparison==='manual'?baseline.content:deterministic!} after={comparison==='ai'?baseline.content:current.content}/>
        </Suspense>}
        {conflict && <p>Restore edits in this file before AI rollback to avoid overwriting manual work.</p>}
        {item.decision && <p>{item.decision} · {item.timestamp} · {item.decisionReason} · {item.comment}</p>}
        {item.status==='BLOCKED' && <p>Correct the source or generated file and revalidate. Technical findings cannot be accepted.</p>}
        {item.status==='PENDING' && !review.completed && <fieldset disabled={!editable}>
          <legend>Local decision</legend>
          <div className="toolbar">
            <label>Decision reason <input maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
            <label>Review comment <input maxLength={500} value={comment} onChange={e=>setComment(e.target.value)}/></label>
            {item.category==='MIGRATION_SKIP' ?
              <button disabled={!reason.trim()||!review.canRelease} onClick={()=>submit('decision','REMOVE_SKIP')}>Remove reviewed skip</button> :
              <button disabled={!reason.trim()} onClick={()=>submit('decision','ACCEPTED')}>Accept mapping</button>}
            <button disabled={!reason.trim()||conflict} onClick={()=>submit('decision','REJECTED')}>Reject mapping</button>
            <button disabled={!reason.trim()} onClick={()=>submit('decision','MANUAL_CORRECTION_REQUIRED')}>Request correction</button>
          </div>
        </fieldset>}
      </>}
    </>}
  </section>
  {report && <ProjectExport key={[report.validationId,review?.session,review?.version].join(":")}
    input={input} validationId={report.validationId} review={review && binding(review)}
    ready={review?.readiness==="READY_FOR_EXECUTION_REVIEW"} busy={busy} setBusy={setBusy}/>}
  </>;
}
