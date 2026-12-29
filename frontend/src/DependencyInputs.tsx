
import {useState,useRef} from 'react';
import type {ProjectResponse} from '../../backend/src/project';
import {excluded, projectLimits} from '../../backend/src/project-policy';

type Inventory=ProjectResponse['project'];
export function DependencyInputs({inventory,add,map}:{inventory:Inventory;
  add:(path:string,file:File)=>void; map:(variables:string[])=>void}) {
  const [path,setPath]=useState('');
  const [text,setText]=useState('');
  const [error,setError]=useState('');
  const upload=useRef<HTMLInputElement>(null);
  const mapped=inventory.dependencies?.configurationInputs??[];
  const paths=new Map<string,string[]>();
  for(const edge of inventory.dependencies?.graph.edges??[]){
    if(edge.status!=='MISSING') continue;
    for(const target of edge.suggestedPaths??[]){
      if(excluded(target)) continue;
      const refs=paths.get(target)??[];
      refs.push(edge.sourcePath+' L'+edge.line);
      paths.set(target,refs);
    }
  }
  const choices=inventory.choices??[];
  const base=inventory.files.some(f=>f.feature?.scenarios.some(s=>s.steps.some(t=>t.text==='url baseUrl')) ||
    f.feature?.background?.steps.some(t=>t.text==='url baseUrl'));
  const config=!inventory.files.some(f=>/(^|\/)karate-config\.js$/i.test(f.path));
  if(!paths.size && !choices.length && !mapped.length && !base) return null;
  if(config && !paths.has('karate-config.js')) paths.set('karate-config.js',['Optional configuration for static analysis']);
  const target=path||[...paths.keys()][0];
  const name=target?.split('/').at(-1);
  function submit(file:File){
    if(file.name!==name || excluded(file.name)) return setError('Select the requested filename.');
    if(!file.size || file.size>projectLimits.file) return setError('Choose a nonempty file up to 256 KiB.');
    setText('');setError('');add(target,file);
  }
  return <section className="setup-grid">
    {!!paths.size && <div className="setup-box">
      <h4>{target==='karate-config.js'?'Add configuration':'Supply a file'}</h4>
      <label className="setup-label">File path<select value={target} onChange={e=>{
        setPath(e.target.value);setText('');setError('');
      }}>{[...paths.keys()].map(p=><option key={p}>{p}</option>)}</select></label>
      <small>{paths.get(target)?.join(', ')}</small>
      <textarea rows={3} spellCheck={false} aria-label="Paste dependency" placeholder={'Paste '+target}
        value={text} onChange={e=>setText(e.target.value)}/>
      <div className="setup-actions">
        <input hidden ref={upload} type="file" aria-label="Upload dependency" onChange={e=>{
          const file=e.target.files?.[0];e.target.value='';if(file) submit(file);
        }}/>
        <button onClick={()=>upload.current?.click()}>Upload file</button>
        <button className="primary" disabled={!text.trim()} onClick={()=>submit(new File([text],name!))}>Add and rescan</button>
      </div>
      <small>Use sanitized files only. Adding a file rechecks nested dependencies and resets manual selections.</small>
      {error && <p role="alert">{error}</p>}
    </div>}
    {(base || mapped.length>0 || choices.length>0) && <div className="setup-box">
      <h4>Environment mappings</h4>
      <small>Names only. Supply values locally after migration.</small>
      {base && <div className="setup-binding"><span>baseUrl</span><code>QE_BASE_URL</code><small>Review destination</small></div>}
      {mapped.map(m=><div className="setup-binding" key={m.binding}>
        <span>{m.binding}</span><code>{m.variable}</code><small>From config · L{m.line}</small>
      </div>)}
      {!!choices.length && <>
        <p>{config?'Add karate-config.js first to preserve shared names. ':''}For an external string, confirm the file-wide mapping below.</p>
        {choices.map(c=><label className="setup-binding" key={c.variable}>
          <span><input type="checkbox" checked={c.selected} onChange={()=>map(choices.filter(v=>v===c?!v.selected:v.selected).map(v=>v.variable))}/>{c.name}</span>
          <code>{c.variable}</code><small>{c.path} L{c.line}</small>
        </label>)}
      </>}
    </div>}
  </section>;
}
