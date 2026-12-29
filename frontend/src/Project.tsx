import { lazy, Suspense, useRef, useState } from 'react';
import { environmentPath, excluded, projectLimits as cap, type ProjectRequest } from '../../backend/src/project-policy.js';
import type { ProjectResponse } from '../../backend/src/project.js';
import {Remediations} from './SecurityFindings';
import { ProjectRecovery } from './ProjectRecovery';
import { ProjectValidation } from './ProjectValidation';
import { ConversionControls, GeneratedPreview } from './ConversionControls';
import type { Candidate } from '../../backend/src/convert-project';
import type { Output } from '../../backend/src/profiles';
import { DependencyInputs } from './DependencyInputs';
import { Dependencies } from './Dependencies';
import { api } from './api';
import type { Jump } from './Editor';

const Editor = lazy(() => import('./Editor'));
type Inventory = ProjectResponse['project'];
type Item = Inventory['files'][number];

// Check ZIP32 names before sending bytes. The backend still performs full
// validation including bounds, path safety, duplicate entries, CRC and links.
class PrivateArchive extends Error {}
class InvalidArchive extends Error {}
function checkArchiveNames(bytes:Uint8Array) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
  const u16=(i:number)=>view.getUint16(i,true);
  const u32=(i:number)=>view.getUint32(i,true);
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let end=bytes.length-22;
  while(end>=Math.max(0,bytes.length-65557)&&u32(end)!==0x06054b50) end--;
  if(end<0 || u32(end)!==0x06054b50 || end+22+u16(end+20)!==bytes.length) throw new InvalidArchive();
  const count=u16(end+10);
  let pos=u32(end+16);
  if(!count || count>cap.entries || pos+u32(end+12)!==end) throw new InvalidArchive();
  for(let i=0;i<count;i++){
    if(u32(pos)!==0x02014b50) throw new InvalidArchive();
    const local=u32(pos+42), length=u16(pos+28);
    if(length>1024 || u32(local)!==0x04034b50 || u16(local+26)!==length) throw new InvalidArchive();
    const path=decoder.decode(bytes.subarray(pos+46,pos+46+length));
    if(path!==decoder.decode(bytes.subarray(local+30,local+30+length))) throw new InvalidArchive();
    if(environmentPath(path)) throw new PrivateArchive();
    pos+=46+length+u16(pos+30)+u16(pos+32);
  }
  if(pos!==end) throw new InvalidArchive();
}

async function encode(file: File, zip=false) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if(zip) checkArchiveNames(bytes);
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

export type Selection={additions?:Map<string,File>;mappings?:string[];parameterize:boolean;files:File[];zip:boolean; replacements:Map<string,File>};
function relative(file:File) {
  if(!file.webkitRelativePath) return file.name;
  return file.webkitRelativePath.slice(file.webkitRelativePath.indexOf("/")+1).normalize("NFC");
}
export async function pack({parameterize,files:selection,zip:archive,replacements,additions,mappings}:Selection): Promise<ProjectRequest> {
  const extra:Pick<ProjectRequest,'additions'|'mappings'>={mappings};
  if(additions?.size){
    extra.additions=[];
    let size=0;
    for(const [path,original] of additions){
      const file=replacements.get(path)??original;
      if(excluded(path) || file.size>cap.file || (size+=file.size)>cap.total) throw new RangeError();
      extra.additions.push({path,data:await encode(file)});
    }
  }
  const first = selection[0];
  if (archive) {
    if (first.size > cap.archive) throw new RangeError();
    return { ...extra,...(parameterize && {parameterize}), name: first.name.replace(/\.zip$/i, ''), zip: await encode(first,true) };
  }
  if (selection.length > cap.entries) throw new RangeError();
  const name = first.webkitRelativePath.split('/')[0] || 'selected';
  const files = [];
  let total = 0;
  for (const original of selection) {
    const file=replacements.get(relative(original)) ?? original;
    if (original.webkitRelativePath && !original.webkitRelativePath.startsWith(name + '/')) throw new Error();
    const path = relative(original);
    if (excluded(path)) files.push({ path, size: file.size });
    else {
      total += file.size;
      if (file.size > cap.file || total > cap.total) throw new RangeError();
      files.push({ path, data: await encode(file) });
    }
  }
  return { ...extra,name, files,...(parameterize && {parameterize}) };
}

function Tree<T extends { path: string; classification: string; status: string; migrationState?:string; complexity?: string }>({ files, depth = 0, selected, pick }: {
  files: T[]; depth?: number; selected?: string; pick: (item: T) => void;
}) {
  const folders = new Map<string, T[]>();
  const leaves = [];
  for (const item of files) {
    const parts = item.path.split('/');
    if (parts.length === depth + 1) leaves.push(item);
    else {
      const name = parts[depth];
      if (!folders.has(name)) folders.set(name, []);
      folders.get(name)!.push(item);
    }
  }
  return <>{Array.from(folders, ([folder, entries]) => <details key={folder} open={depth === 0}>
    <summary>{folder} / ({entries.length})</summary>
    <Tree files={entries} depth={depth + 1} selected={selected} pick={pick}/>
  </details>)}
  {leaves.map(item => <button key={item.path} aria-pressed={selected === item.path} onClick={() => pick(item)}>
    {item.path.split('/').pop()} <small>{item.classification} · {item.migrationState==='DEPENDENCY_BLOCKED'?'Dependency blocked':item.complexity ?? item.status.replaceAll('_', ' ')}</small>
  </button>)}</>;
}

export function Project({ aiEnabled }: { aiEnabled: boolean }) {
  const [candidate, setCandidate] = useState<Candidate>();
  const [generated, setGenerated] = useState<Output>();
  const folder = useRef<HTMLInputElement>(null);
  const archive = useRef<HTMLInputElement>(null);
  const selection = useRef<Selection | undefined>(undefined);
  const [inventory, setInventory] = useState<Inventory>();
  const [selected, setSelected] = useState<Item>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [outputJump,setOutputJump] = useState<Jump>();
  const [stale,setStale] = useState(false);
  const [parameterize,setParameterize]=useState(true);
  const [editing,setEditing]=useState(false);
  const [scan,setScan]=useState(0);
  const [jump, setJump] = useState<Jump>();
  function pick(item: Item, line?: number, output?: Output) {
    if (editing) return;
    setOutputJump(undefined);
    if (candidate) setGenerated(output ?? candidate.files.find(f => f.sources.includes(item.path)));
    setSelected(item);
    setJump(line ? { side: 'source', line } : undefined);
  }
  function clear() {
    setStale(!!candidate);
    setEditing(false);
    selection.current = undefined;
    setInventory(undefined);
    setCandidate(undefined);
    setGenerated(undefined);
    setSelected(undefined);
    setJump(undefined);
    setError('');
  }
  async function load(files?: File[], zip = false, replacement?:{path:string;file:File;parameterize?:boolean},next?:Selection) {
    if (files && !files.length) return;
    if (files) clear();
    setError('');
    if (replacement || next) {
      setStale(!!candidate || stale);
      setCandidate(undefined);setGenerated(undefined);
    }
    setBusy(replacement?"Rescanning project":files?"Importing project":"Analyzing project");
    try {
      const current:Selection=next??(files ? {parameterize,files,zip,replacements:new Map<string,File>()} : {...selection.current!});
      if (replacement?.parameterize) current.parameterize=true;
      if(replacement) current.mappings=undefined;
      if (replacement) current.replacements=new Map(current.replacements).set(replacement.path,replacement.file);
      const request = await pack(current);
      const res = await fetch(api + 'project/' + (files || replacement ? 'import' : 'analyze'), {
        method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request),
        signal: AbortSignal.timeout(60000),
      });
      const result = await res.json();
      if (!res.ok || !result.ok) {
        const messages: Record<string, string> = {
          INVALID_SCHEMA: 'Project request unsupported. Check that the local backend is running the current build.',
          INVALID_ARCHIVE: 'Invalid or unsafe ZIP. Use a standard ZIP without nested archives or links.',
          UNSAFE_PATH: 'Unsafe or sensitive path. Check the project and file names.',
          DUPLICATE_PATH: 'Duplicate or conflicting paths. Check name casing.',
          TOO_LARGE: 'Project exceeds upload or analysis limits.',
        };
        setError(messages[result.error?.code] ?? 'Import or analysis failed. Check the project and retry.');
        return;
      }
      const project: Inventory = result.project;
      if (!next && !files && !replacement && project.revision !== inventory?.revision) {
        setError('Project changed. Import it again before analysis.');
        return;
      }
      setEditing(false);
      setScan(n=>n+1);
      setParameterize(current.parameterize);
      selection.current = current;
      setInventory(project);
      setJump(undefined);
      setSelected(project.files.find(f => !files && f.path === selected?.path) ??
        project.files.find(f=>f.status==="SECURITY_BLOCKED") ??
        project.files.find(f => f.classification === 'FEATURE') ?? project.files[0]);
    } catch (e) {
      setError(e instanceof PrivateArchive ? 'ZIP kept local. Remove .env files and variants from the archive, then upload it again.' :
        e instanceof InvalidArchive ? 'Invalid archive. Rebuild as a standard ZIP and try again.' :
        e instanceof RangeError ? 'Project exceeds upload limits.' : 'Cannot read the project or reach the local backend.');
    } finally {
      setBusy('');
    }
  }
  const quarantined=inventory?.files.filter(f=>f.status==='SECURITY_BLOCKED')??[];
  const analyzed = inventory && inventory.status !== 'IMPORTED';
  return <section className="project">
    <h2>Project inventory</h2>

    <label><input type="checkbox" disabled={!!busy||!!inventory} checked={parameterize}
      onChange={e=>setParameterize(e.target.checked)}/> Parameterize sensitive literals</label>
    <small> Select before import. Clear the project to change this setting. Parameterized projects use local conversion only.</small>
    <p>Inspect a local Karate project without running it. Analyze dependencies for migration planning. Review generated candidates before use.</p>
    <p>Use sanitized data only. Remove .env files before creating a ZIP. Other archive contents reach the local server for scanning. Switching back clears this project.</p>
    <div className="toolbar">
      <input hidden type="file" multiple ref={folder} aria-label="Project folder" {...{ webkitdirectory: '' }}
        onChange={e => { void load(Array.from(e.target.files ?? [])); e.target.value = ''; }}/>
      <input hidden type="file" accept=".zip" ref={archive} aria-label="Project ZIP"
        onChange={e => { void load(Array.from(e.target.files ?? []), true); e.target.value = ''; }}/>
      <button disabled={!!busy} onClick={() => folder.current?.click()}>Choose folder</button>
      <button disabled={!!busy} onClick={() => archive.current?.click()}>Upload ZIP</button>
      <button className="primary" disabled={editing || !!busy || !inventory || !!analyzed} onClick={() => load()}>Analyze project</button>
      {inventory && <button disabled={!!busy} onClick={clear}>Clear project</button>}
      <small>512 entries · 256 KiB per file · 4 MiB total · 2 MiB ZIP</small>
    </div>
    {busy && <p role="status" className="banner">{busy}…</p>}
    {error && <p role="alert" className="banner error">{error}</p>}
    {inventory && analyzed && !editing && !busy && <DependencyInputs key={inventory.revision} inventory={inventory}
      add={(path,file)=>load(undefined,false,undefined,{...selection.current!,mappings:undefined,
        additions:new Map(selection.current?.additions).set(path,file)})}
      map={mappings=>load(undefined,false,undefined,{...selection.current!,mappings})}/>}
    {inventory && !editing && !busy && <Remediations project aiEnabled={aiEnabled}
      items={candidate?.remediations??inventory.files.flatMap(f=>f.remediations??[])}
      variables={candidate?.configuration.variables}
      blockedFiles={quarantined.map(f=>f.path)}
      blockedFindings={quarantined.reduce((n,f)=>n+(f.securityFindingCount??f.securityFindings.length),0)}
      go={r=>{const file=inventory.files.find(f=>f.path===r.source);if(file)pick(file,r.sourceLine);}}/>}
    {inventory && <>
      <h3>{inventory.name} · {inventory.status} {analyzed && ' · Complexity ' + inventory.complexity}</h3>
      <div className="counts">{Object.entries(inventory.summary).map(([key, value]) =>
        <span key={key}>{key.replace(/[A-Z]/g, m => ' ' + m.toLowerCase())} <b>{!analyzed &&
          ['scenarios','executions','steps','assertions','parsingFailures','manualReview'].includes(key) ? '—' : value}</b></span>)}</div>
      {analyzed && <details><summary>Feature readiness · {inventory.summary.features} features</summary>
        {inventory.files.filter(f => f.complexity).map(f => <div key={f.path}>
          <button className="link" onClick={() => pick(f)}>{f.path}</button> <b>{f.complexity}</b>
          {f.syntax && ['SUPPORTED','REVIEW','UNSUPPORTED'].map(k =>
            <span key={k}> · {f.syntax!.filter(s => s.support === k).length} {k.toLowerCase()}</span>)}
        </div>)}
      </details>}
      {analyzed && <p>Readiness is a syntax estimate. Review dependencies, unsupported steps and parse errors before migration.</p>}
      {inventory.summary.blocked>0 && <div className="toolbar">
        <b>Security findings · Select a blocked file</b>
        {quarantined.map(f=>
          <button key={f.path} disabled={busy!==""||editing} onClick={()=>pick(f)}>{f.path} ({f.securityFindingCount??f.securityFindings.length})</button>)}
      </div>}
      {selected?.migrationState==='DEPENDENCY_BLOCKED' && <p role="alert">Dependency blocked · {selected.blockedBy?.join(', ')}. Inspect Dependencies and correct the required file first.</p>}
      {selected?.status==="SECURITY_BLOCKED" && <ProjectRecovery key={scan+":"+selected.path}
        file={selected} busy={!!busy} upload={()=>archive.current?.click()}
        local={selection.current?.zip && !selection.current.additions?.has(selected.path)?undefined:selection.current?.replacements.get(selected.path) ??
          selection.current?.additions?.get(selected.path) ?? selection.current?.files.find(f=>relative(f)===selected.path)}
        editing={setEditing} replace={(file,parameterize)=>load(undefined,false,{path:selected.path,file,parameterize})}/>}
      <div hidden={editing}>
      {analyzed && <ConversionControls locate={(path,line)=>{
        const file=inventory.files.find(f=>f.path===path);
        if(file) pick(file,line);
      }} key={inventory.revision} enabled={aiEnabled && !inventory.choices?.some(c=>c.selected) && !inventory.files.some(f=>f.remediations?.length)} busy={!!busy} revision={inventory.revision}
        pack={() => pack(selection.current!)} setBusy={setBusy} setError={setError}
        result={candidate} update={c => {
          setStale(!c && !!candidate);
          setCandidate(c);
          const output = c?.files.find(f => f.kind === 'TEST') ?? c?.files[0];
          setGenerated(output);
          const original = inventory.files.find(f => f.path === output?.sources[0]);
          if (original) pick(original, undefined, output);
        }}/>}
      {stale && !busy && <p>Project changed. Previous conversion, validation, review and export are stale. Analyze and convert again.</p>}
      {candidate && <ProjectValidation candidate={candidate} update={next=>{
          setCandidate(next);
          setGenerated(next.files.find(f=>f.path===generated?.path));
        }} busy={!!busy} setBusy={setBusy} setError={setError}
        pack={() => pack(selection.current!)} go={(row,output) => {
          const original = inventory.files.find(f=>f.path === row.source);
          const file = candidate.files.find(f=>f.path === row.path);
          if (original) pick(original,output ? undefined : row.sourceLine ?? 1,file);
          else { setSelected(undefined); setGenerated(file); }
          if (output && file) setOutputJump({side:"output",line:row.line ?? 1});
        }}/>}
      <div className={candidate ? 'project-grid comparison' : 'project-grid'}>
        <div>
          <nav aria-label="Project files"><h4>Karate sources</h4>
            <Tree files={inventory.files} selected={selected?.path} pick={pick}/>
          </nav>
          {candidate && <nav aria-label="Generated files"><h4>Generated Playwright</h4>
            <Tree files={candidate.files.map(f => ({ ...f, classification: f.kind }))} selected={generated?.path}
              pick={out => {
                setGenerated(out);
                const original = inventory.files.find(f => f.path === out.sources[0]);
                if (original) pick(original, undefined, out);
                else setSelected(undefined);
              }}/>
          </nav>}
        </div>
        {selected && <section>
          <h4>{selected.path} · {selected.size} bytes · {selected.status.replaceAll('_',' ')}</h4>
          {selected.warning && <p className="banner">{selected.warning}</p>}
          {selected.source !== undefined && <Suspense fallback="Loading editor…">
            <Editor key={selected.path} side="source" readOnly value={selected.source} jump={jump} onChange={() => {}}/>
          </Suspense>}
          {selected.syntax && <details><summary>Step support · {selected.syntax.length} source steps</summary>
            {selected.syntax.map(s => <button key={s.line} onClick={() => pick(selected, s.line)}>L{s.line} {s.command} · {s.support}</button>)}
          </details>}
        </section>}
        {candidate && !selected && <p>Generated framework file</p>}
        {candidate && (generated ? <GeneratedPreview key={generated.path} file={generated} jump={outputJump} busy={!!busy} edit={content=>{
          const next = {...generated,content};
          setGenerated(next);
          setCandidate({...candidate,files:candidate.files.map(f=>f.path === next.path ? next : f)});
        }}/> : <p>No generated file for this source.</p>)}
      </div>
      </div>
      <h3>Exclusions, warnings and parsing errors ({inventory.warnings.length})</h3>
      <div role="list" aria-label="Import warnings">{inventory.files.filter(f => f.warning).map(f => <div role="listitem" key={f.path}>
        <button className="link" onClick={() => pick(f, f.errors?.[0]?.line)}>{f.path}</button> · {f.status.replaceAll('_',' ')} · {f.warning}
        {f.securityFindings.map(s => ' · ' + s.category + ' L' + s.line)}
        {f.errors?.map(e => ' · ' + e.code + ' L' + e.line)}
      </div>)}</div>
      {inventory.dependencies && <Dependencies key={inventory.revision} report={inventory.dependencies}
        go={(path, line) => {
          pick(inventory.files.find(f => f.id === path)!, line);

        }}/>}
      {analyzed && <details open><summary>Dependency and review candidates ({inventory.references.length})</summary>
        <div className="candidates">{inventory.references.map(r => <div key={JSON.stringify([r.path,r.line,r.category])}>
          <button className="link" onClick={() => pick(inventory.files.find(f => f.path === r.path)!, r.line)}>{r.path} L{r.line}</button>
          <b>{r.category}</b> <code>{r.syntax}</code>
        </div>)}</div>
      </details>}
    </>}
  </section>;
}
