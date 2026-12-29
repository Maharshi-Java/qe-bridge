import { lazy, Suspense, useState } from 'react';
import type { ProjectFile } from '../../backend/src/project';
import { projectLimits } from '../../backend/src/project-policy';
import { SyntheticRecovery } from './SyntheticRecovery';
import { SecurityFindings } from './SecurityFindings';
import type { Jump } from './Editor';

const Editor=lazy(()=>import('./Editor'));
interface Props {
  file:ProjectFile; local?:File; busy:boolean;
  upload:()=>void; replace:(file:File,parameterize?:boolean)=>void; editing:(open:boolean)=>void;
}
export function ProjectRecovery({file,local,busy,upload,replace,editing}:Props) {
  const [draft,setDraft]=useState<string>();
  const [initial,setInitial]=useState<string>();
  const [jump,setJump]=useState<Jump>();
  const [error,setError]=useState('');
  const [opening,setOpening]=useState(false);
  async function open(line:number) {
    if (opening || busy || !local) return;
    setError('');
    if (draft===undefined) {
      setOpening(true);
      try {
        if (local.size>projectLimits.file) throw new RangeError();
        const text=new TextDecoder('utf-8',{fatal:true}).decode(await local.arrayBuffer());
        if (text.includes('\0') || text.split(/\r\n?|\n/).some(l=>l.length>8192)) throw new Error();
        setInitial(text);setDraft(text);
        editing(true);
      } catch {setError('Cannot open this file as bounded UTF-8 text. Replace it locally.');return;}
      finally {setOpening(false);}
    }
    setJump({side:'source',line});
  }
  function submit(next?:File) {
    if (!next) return;
    if (next.size>projectLimits.file || next.name!==local?.name) {
      setError('Select a replacement with the same filename, up to 256 KiB.');return;
    }
    setError('');
    replace(next);
  }
  return <section aria-label="Blocked file recovery">
    <h3>{file.path} · Security blocked</h3>
    {!!file.securityFindings.length && <SecurityFindings recovery={file.recovery} items={file.securityFindings} limit={20}
      go={local ? f=>void open(f.line) : undefined}/>}
    {!local ? <>
      <p>Correct the indicated file locally, rebuild the ZIP with the same relative paths and upload it to rescan.</p>
      <button disabled={busy} onClick={upload}>Upload corrected ZIP</button>
    </> : <>
      <p>Opening a line reveals the original text from your local file. Edits stay in memory until you rescan.
        Rescanning sends the updated project to the local backend and resets conversion and review. The file on disk is unchanged.</p>
      {draft===undefined ? <div className="toolbar">
        <button disabled={busy||opening} onClick={()=>open(file.securityFindings[0]?.line ?? 1)}>Edit local copy</button>
        <label>Replace and rescan <input type="file" disabled={busy||opening}
          onChange={e=>{submit(e.target.files?.[0]);e.target.value='';}}/></label>
      </div> : <>
        <p>Findings refer to the last scan. Check the corrected text before rescanning.</p>
        {draft===initial && file.path.toLowerCase().endsWith('.feature') && <SyntheticRecovery source={draft}
          findings={file.securityFindings} recovery={file.recovery} busy={busy} apply={source=>replace(new File([source],local.name),true)}/>}
        <Suspense fallback="Opening local editor…">
          <Editor side="source" readOnly={busy} value={draft} jump={jump} onChange={setDraft}/>
        </Suspense>
        <button disabled={busy} onClick={()=>submit(new File([draft],local.name))}>Rescan corrected file</button>
        <button disabled={busy} onClick={()=>{setDraft(undefined);editing(false);}}>Discard local edits</button>
      </>}
      {error && <p role="alert">{error}</p>}
    </>}
  </section>;
}
