
import type {Candidate} from '../../backend/src/convert-project';
import type {ProjectResponse} from '../../backend/src/project';
import {api,ApiError,type DocumentState} from './api';
import {pack,type Selection} from './Project';
import {DependencyInputs} from './DependencyInputs';
import {SecurityFindings} from './SecurityFindings';

export interface InlineSession {
  selection:Selection;
  inventory:ProjectResponse['project'];
  pending:boolean;
  candidate?:Candidate;
}

export function needsSetup(doc:DocumentState){
  if(doc.inline) return true;
  // Route only likely external references. The backend determines actual paths and scope.
  const steps=doc.source.split(/\r?\n/).filter(line=>/^\s*(?:\*|Given|And|When|Then|But)\s+/.test(line));
  return /^\s*(?:\*|Given|And|When|Then|But)\s+def\s+\w+\s*=\s*\r?\n\s*call(?:once)?\s+read\(/m.test(doc.source) ||
    steps.some(line=>/\b(?:read|karate\.call(?:Single)?)\s*\(/.test(line)) ||
    (steps.some(line=>/\burl\s+(?:config\.)?baseUrl\s*$/.test(line)) &&
      !steps.some(line=>/\bdef\s+baseUrl\s*=/.test(line)));
}

async function post(action:string,body:unknown){
  const response=await fetch(api+'project/'+action,{
    method:'POST',credentials:'omit',redirect:'error',cache:'no-store',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(120000)
  });
  const result=await response.json();
  if(!response.ok || !result.ok) throw new ApiError('Dependency '+action+' failed. Check relative paths, file sizes and the local backend.');
  return result;
}

export async function resolveInline(doc:DocumentState,selection:Selection,pending:boolean,explicit=false):Promise<InlineSession>{
  const project=await pack(selection);
  const inventory:InlineSession['inventory']=(await post('analyze',project)).project;
  if(!inventory?.dependencies) throw new ApiError('Dependency analysis unavailable. Check the local backend.');
  const session={selection,inventory,pending};
  if(!pending || inventory.files.some(f=>f.status==='SECURITY_BLOCKED'||f.status==='PARSE_FAILED') ||
    inventory.dependencies.graph.edges.some(e=>e.status!=='RESOLVED'||e.circular) ||
    (!explicit && inventory.choices.some(c=>!c.selected))) return session;
  const candidate:Candidate=(await post('convert',{project,revision:inventory.revision,mode:'deterministic'})).candidate;
  if(candidate?.revision!==inventory.revision || !candidate.results.some(r=>r.source===doc.filename))
    throw new ApiError('No current result for this feature. Check the supplied files and retry.');
  return {...session,pending:false,candidate};
}

export function InlineDependencies({doc,busy,change,partial}:{
  doc:DocumentState;busy:boolean;change:(selection:Selection)=>void;partial:()=>void
}){
  const {selection,inventory,pending,candidate}=doc.inline!;
  const edges=inventory.dependencies!.graph.edges;
  const caller=candidate?.results.find(r=>r.source===doc.filename);
  const added=selection.additions??new Map<string,File>();
  const blocked=inventory.files.filter(f=>f.status==='SECURITY_BLOCKED'||f.status==='PARSE_FAILED');
  const missing=edges.filter(e=>e.status!=='RESOLVED'||e.circular);
  function modify(path:string,file?:File){
    const additions=new Map(added);
    if(file) additions.set(path,file);
    else additions.delete(path);
    change({...selection,additions,mappings:undefined});
  }
  const configFiles=inventory.files.filter(f=>f.classification==='CONFIGURATION');
  const issues=candidate?.results.filter(r=>!r.output)??[];
  const unresolved=inventory.choices.filter(c=>!c.selected);
  const stage=blocked.length?'File blocked':missing.length?'Files needed':issues.length?'Conversion blocked':
    candidate?'Review required':unresolved.length?'Confirm mappings':'Ready to convert';
  const attention=blocked.length || missing.length || issues.length;
  const steps=inventory.files.find(f=>f.path===doc.filename)?.feature?.scenarios??[];
  const titles=steps.filter(s=>s.kind==='outline' && s.examples.some(e=>
    [...s.name.matchAll(/<([\w.-]+)>/g)].some(m=>!e.header?.cells.includes(m[1]))));
  return <fieldset className="convert-panel setup" disabled={busy} aria-label="Required dependencies">
    <div className="setup-head">
      <div><h3>Migration prerequisites</h3>
        <small>{added.size} supplied · {edges.length-missing.length} of {edges.length} references resolved · Local only</small>
      </div>
      <strong role="status" className={attention?'needs-file':candidate||unresolved.length?'needs-review':'ready'}>{busy?'Checking inputs…':stage}</strong>
    </div>
    {inventory.files.map(f=><div className="setup-file" key={f.path}>
      <b>{f.path}</b><span>{f.status==='SECURITY_BLOCKED'?'Security blocked':f.status==='PARSE_FAILED'?'Parse failed':
        f.migrationState==='DEPENDENCY_BLOCKED'?'Waiting for dependencies':f.status==='ANALYZED'?'Analyzed':f.status}</span>
      {added.has(f.path) && <button onClick={()=>modify(f.path)}>Remove</button>}
    </div>)}
    {blocked.map(f=><div className="setup-alert" key={f.path} role="alert">
      <b>{f.path} · {f.status}</b>
      <p>{f.securityFindings[0]?.reason} {added.has(f.path)?'Remove the file and supply a corrected copy.':'Correct the source and analyze again.'}</p>
      {!!f.securityFindings.length && <details><summary>Security details ({f.securityFindings.length})</summary><SecurityFindings items={f.securityFindings} limit={100}/></details>}
    </div>)}
    {missing.filter(e=>!e.suggestedPaths?.length && e.status!=='SECURITY_BLOCKED').map(e=>
      <p className="setup-alert" key={e.id}>{e.sourcePath} L{e.line} · {e.circular?'Circular dependency':e.reason}</p>)}
    {titles.map(s=><p key={s.line} className="setup-alert">Outline L{s.line} · Match the title placeholder exactly to an Examples column ({s.examples[0]?.header?.cells.join(', ')}).</p>)}
    {!!configFiles.length && <p className="setup-hint">Configuration is inspected without running it. Review dynamic setup and browser settings separately.</p>}
    {candidate?.dependencies.filter(d=>d.target?.endsWith('.js')).map(d=>
      <div key={d.id} className={d.status==='MAPPED'?'setup-box':'setup-alert'}>
        <b>{d.target} · {d.status==='MAPPED'?'Static configuration mapped':'Manual configuration required'}</b>
        {d.status==='MAPPED'?<>
          <p>Converted without running JavaScript. Review the destination and supply fresh session values locally. Never paste live cookies or nonces.</p>
          {candidate.remediations.filter(r=>r.source===d.target).map(r=>
            <div className="setup-binding" key={r.id}><span>Source L{r.sourceLine}</span><code>{r.variable}</code><small>Required locally</small></div>)}
          <p>Open Security checks and .env.example below for the template. Keep the generated helper with the test.</p>
        </>:<p>{d.reason} Review the affected scenario under Unresolved.</p>}
      </div>)}
    {issues.map(r=><p className="setup-alert" key={r.source}>{r.source} · {r.reason}</p>)}
    {!busy && <DependencyInputs key={inventory.revision} inventory={inventory} add={modify}
      map={mappings=>change({...selection,mappings})}/>}
    {!!missing.length && !blocked.length && <button className="link" onClick={partial}>Preview partial conversion without helpers</button>}
    {!attention && <p className="setup-note">{caller ? 'Preview generated. Check configuration, skipped tests and helper imports before use. Runtime unverified.' :
      pending?'Confirm external strings or click Convert again to leave them for review.':'Select Convert when the files and mappings are ready.'}</p>}
    {!!candidate?.outputFindings.length && <SecurityFindings items={candidate.outputFindings} limit={100}/>}
    {candidate && <details><summary>Related generated files and configuration</summary>
      {candidate.files.filter(f=>f.path!==caller?.output).map(f=><details key={f.path}>
        <summary>{f.path}</summary><pre>{f.content}</pre>
      </details>)}
      {candidate.issues.map((i,n)=><p key={n}>{i.source} · {i.reason}</p>)}
    </details>}
    <small>Editing the main source clears supplied files and results.</small>
  </fieldset>;
}
