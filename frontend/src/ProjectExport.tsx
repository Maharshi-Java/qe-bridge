import { useState } from 'react';
import { api,download } from './api';
import type { ExportMode,ExportPreview,ExportRequest } from '../../backend/src/export-project';
import type { Binding } from '../../backend/src/review';
import type { ValidationRequest } from '../../backend/src/validate-project';

interface Props {
  input:ValidationRequest; validationId:string; review?:Binding; ready:boolean; busy:boolean;
  setBusy:(message:string)=>void;
}

export function ProjectExport({input,validationId,review,ready,busy,setBusy}:Props) {
  const [mode,setMode]=useState<ExportMode>('review');
  const [preview,setPreview]=useState<ExportPreview>();
  const [ack,setAck]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  function reset() {
    setPreview(undefined);setError('');setMessage('');setAck(false);
  }
  async function request(zip:boolean) {
    if (zip && (!preview?.eligible || (mode==='review' && !ack))) return;
    if (!zip) reset();
    setBusy(zip?'Verifying and downloading package':'Preparing package preview');
    setError('');setMessage('');
    try {
      const body:ExportRequest={input,review,validationId,mode,...zip?{acknowledged:ack,previewId:preview?.previewId}:{}};
      const res=await fetch(api+'project/export'+(zip?'':'/preview'),{method:'POST',credentials:'omit',
        cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
        signal:AbortSignal.timeout(120000)});
      if (!res.ok) {
        reset();
        const messages:Record<string,string>={
          SECURITY_REVIEW:'Package blocked by security checks. Inspect sensitive content, destinations and executable changes.',
          STALE_PROJECT:'Revision or review expired. Revalidate and refresh the review.',
          TOO_LARGE:'Package or request exceeds export limits.',
          EXPORT_BLOCKED:'Current review and validation gates prevent this download.',
          OUTPUT_COLLISION:'Duplicate package paths. Check profile directory names.',
        };
        const result=await res.json();
        setError(result.error?.stage==='PACKAGE_INTEGRITY'?'Package integrity check failed. Review unexpected files, unsafe edits, destinations and skip markers.':messages[result.error?.code] ?? 'Package rejected. Check the project and configuration.');
        return;
      }
      if (!zip) {
        const data=await res.json();
        if (data.preview?.validationId!==validationId || data.preview.mode!==mode) throw new Error();
        setPreview(data.preview);
        return;
      }
      const blob=await res.blob();
      const digest=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
      const sha=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
      if (sha!==preview!.previewId || blob.type!=='application/zip') throw new Error();
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');
      link.href=url; link.download=preview!.filename; link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
      setMessage('ZIP verified and download requested.');
    } catch {
      reset();setError('Could not verify the package. Check the local service and preview again.');
    } finally {setBusy('');}
  }
  return <section className="convert-panel" aria-label="Project export">
    <h3>Export Playwright project</h3>
    <div className="toolbar">
      <label>Package mode <select disabled={busy} value={mode} onChange={e=>{reset();setMode(e.target.value as ExportMode);}}>
        <option value="review">Review package</option>
        <option value="review-completed" disabled={!ready}>Review-completed package</option>
      </select></label>
      <button disabled={busy} onClick={()=>request(false)}>Preview package</button>
      <button className="primary" disabled={busy||!preview?.eligible||(mode==='review'?!ack:!ready)}
        onClick={()=>request(true)}>Download Project ZIP</button>
    </div>
    {!ready && <p>Review-completed export requires a current completed review with all gates satisfied.</p>}
    {error && <p className="banner error" role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {preview && <>
      <p><b>{preview.filename}</b> · {preview.fileCount} files · {preview.bytes.toLocaleString()} bytes</p>
      <p>{preview.profile} · Static {preview.validationStatus} · Review {preview.reviewStatus} · Runtime {preview.runtimeVerification}</p>
      <p>Required environment names are in .env.example. Your private .env stays local.</p>
      {[...preview.blockers,...preview.warnings].map((w,i)=><p className="banner" key={i}>{w}</p>)}
      <details><summary>Package inventory ({preview.inventory.length})</summary>
        <div className="scroll"><table><thead><tr><th>Relative path</th><th>Bytes</th><th>SHA-256</th></tr></thead>
          <tbody>{preview.inventory.map(f=><tr key={f.path}><td>{f.path}</td><td>{f.size}</td><td><code>{f.sha256}</code></td></tr>)}</tbody></table></div>
      </details>
      <details><summary>Outstanding findings ({preview.findings.length})</summary>
        {preview.findings.map(f=><p key={f.id}>{f.path ?? f.source} · {f.category} · {f.reason}</p>)}
      </details>
      <details><summary>Download migration reports</summary>
        {preview.reports.map(f=><button className="link" key={f.path}
          onClick={()=>download(f.path.split('/').pop()!,f.content)}>{f.path}</button>)}
      </details>
      {mode==='review' && <label><input type="checkbox" disabled={busy} checked={ack} onChange={e=>setAck(e.target.checked)}/>
        I acknowledge this package requires manual review and is not cleared for execution.</label>}
    </>}
  </section>;
}
