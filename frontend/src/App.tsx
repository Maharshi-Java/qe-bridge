import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ApiError, bytes, currentResult, download, exportName, readFeatures, request, sample,
  type Action, type DocumentState, type HealthResponse } from './api';
import { SyntheticRecovery } from './SyntheticRecovery';
import { SecurityFindings, Remediations } from './SecurityFindings';
import { Project,type Selection } from './Project';
import {InlineDependencies,needsSetup,resolveInline} from './InlineDependencies';
import { Brand, Icon } from './Icons';
import { Review, type Tab } from './Review';
import type { Jump } from './Editor';

const Editor = lazy(() => import('./Editor'));
const transmission = 'Eligible unresolved content may be sent to the configured enterprise-approved AI provider.';
const approval = 'I confirm that the selected content is synthetic or approved and sanitized, and I authorize this transmission.';
const acknowledgment = 'This output is incomplete, unvalidated or requires review. Manual migration work remains. Continue with this export?';

function stateOf(file: DocumentState) {
  const result = currentResult(file);
  if (file.error) return 'Request failed';
  if(file.inline?.candidate) return file.code?'Review required':'Blocked';
  if(file.inline?.inventory.summary.blocked) return 'File blocked';
  if(file.inline) return 'Dependency setup';
  if (file.edited && !result) return 'Unvalidated';
  if (result?.complete) return 'Structurally valid';
  if (result?.report.status === 'INVALID') return 'Validation failed';
  if (result?.report.status === 'REVIEW_REQUIRED') return 'Review required';
  if (result) return 'Incomplete';
  return file.parsed ? 'Parsed' : 'Ready';
}

function notices(file: DocumentState) {
  const messages: string[] = [];
  const original = file.converted;
  if (original?.modeWarnings.includes('AI_SCOPE_RESTRICTED')) messages.push('Sensitive values parameterized locally. Groq was not contacted.');
  else if (original?.modeWarnings.length) messages.push('AI unavailable. Deterministic output retained.');
  for (const code of original?.report.ai.warnings ?? []) {
    messages.push(code === 'TIMEOUT' ? 'AI provider timed out. Review the remaining unresolved items.'
      : 'AI assistance · ' + code.toLowerCase().replaceAll('_', ' ') + '. Review the remaining unresolved items.');
  }
  if (original?.report.ai.enabled && !original.report.ai.attempted
    && !original.report.ai.warnings.length && original.report.unresolvedItems.length) {
    messages.push('No unresolved items qualified for AI assistance. Check the Unresolved tab for details.');
  }
  if (original?.report.ai.accepted.length) messages.push('AI-assisted tests remain skipped. Human review is required.');
  if (file.validated) messages.push('Revalidated against the deterministic baseline. Origins describe the initial conversion.');
  return messages.join(' ');
}



export function App() {

  const [projectMode, setProjectMode] = useState(false);
  const [files, setFiles] = useState<DocumentState[]>(() => [sample()]);
  const [selected, setSelected] = useState(files[0].filename);
  const doc = files.find(f => f.filename === selected)!;
  const [health, setHealth] = useState<HealthResponse | null>();
  const [busy, setBusy] = useState('Connecting');
  const [notice, setNotice] = useState('');
  const [parameterize,setParameterize]=useState(false);
  const [ai, setAI] = useState(false);
  const [editable, setEditable] = useState(false);
  const [jump, setJump] = useState<Jump>();
  const [tab, setTab] = useState<Tab>('Summary');
  const upload = useRef<HTMLInputElement>(null);
  const result = currentResult(doc);
  const scan = result ?? doc.parsed;
  const sensitive = needsSetup(doc) || !!scan?.remediations?.length || !!doc.findings?.length;
  const canAI = health?.capabilities.aiEnabled === true;
  const size = health?.capabilities.limits.sourceBytes ?? 65536;
  const error = !doc.source.trim() ? 'Enter Karate source to continue.'
    : bytes(doc.source) > size ? 'Source exceeds the file size limit.' : doc.error;
  const status = stateOf(doc);
  const info = notices(doc);
  function update(filename: string, changes: Partial<DocumentState>) {
    setFiles(all => all.map(f => f.filename === filename ? { ...f, ...changes } : f));
  }
  function switchTo(name: string) {
    setSelected(name);
    setJump(undefined);
    setTab('Summary');
    setEditable(false);
  }
  function offline() {
    setHealth(null);
    setAI(false);
  }
  async function connect(initial = false) {
    setBusy('Connecting');
    try {
      const h = await request('health');
      setHealth(h);
      if (initial) await run('convert', [doc], false);
    } catch {
      offline();
    } finally {
      setBusy('');
    }
  }
  useEffect(() => { void connect(true); }, []);

  async function add(picked: File[]) {
    if (!picked.length) return;
    setBusy('Reading files');
    const existing = files.filter(f => !f.sample || f.edited || f.error);
    try {
      const loaded = await readFeatures(picked, existing, health?.capabilities.limits.files ?? 5, size);
      setNotice(loaded.errors.join(' '));
      if (loaded.files.length) {
        setFiles([...existing, ...loaded.files]);
        switchTo(loaded.files[0].filename);
        setAI(false);
      }
    } finally {
      setBusy('');
    }
  }

  function close(name: string) {
    if (!window.confirm('Close ' + name + '? Its in-memory source and results will be removed.')) return;
    const next = files.filter(f => f.filename !== name);
    if (!next.length) next.push({ filename: 'untitled.feature', source: '', code: '' });
    setFiles(next);
    if (selected === name) switchTo(next[0].filename);
  }

  function recover(source:string, restore=false) {
    const next:DocumentState={filename:doc.filename,source,code:'',parameterize:true,
      originalSource:restore?undefined:doc.originalSource??(source!==doc.source?doc.source:undefined)};
    setFiles(all=>all.map(f=>f.filename===doc.filename?next:f));
    setAI(false);
    void run('parse',[next],false);
  }

  function analyze() {
    if (doc.edited && !window.confirm('Discard the edited output and analyze the original source?')) return;
    const next = {filename:doc.filename,source:doc.source,originalSource:doc.originalSource,sample:doc.sample,inline:doc.inline,parameterize:true,code:''};
    setFiles(all=>all.map(f=>f.filename===doc.filename ? next : f));
    setAI(false);
    void run('parse',[next],false);
  }

  async function run(action: Action, targets = [doc], assisted = ai && canAI && !sensitive,
    selection?:Selection, partial=false) {
    const useAI = action === 'convert' && assisted && targets.some(f=>!needsSetup(f));
    if (useAI && !window.confirm([transmission, targets.map(f => f.filename).join(', '), approval].join('\n\n'))) return;
    if (action === 'convert' && targets.some(f => f.edited)
      && !window.confirm('Replace your edited output with a new conversion?')) return;
    setNotice('');
    setTab('Summary');
    setJump(undefined);
    setEditable(false);
    let failed = 0;
    let review = 0;
    try {
      for (const [i, f] of targets.entries()) {
        const { filename, source } = f;
        const input = { filename, source,...((parameterize || f.parameterize) && {parameterize:true}) };
        const progress = action === 'convert' ? 'Converting' : action === 'validate' ? 'Validating' : input.parameterize ? 'Analyzing locally' : 'Parsing';
        setBusy(progress + (targets.length > 1 ? ` ${i + 1}/${targets.length} ? ${filename}` : ''));
        try {
          if (!source.trim() || bytes(source) > size) throw new ApiError('Check the source text and file size.');
          const clear = { error: undefined, retry: undefined, findings:undefined,recovery:undefined, rescan:undefined };
          if(!partial && action!=='validate' && needsSetup(f)){
            setAI(false);
            setBusy('Checking dependencies');
            update(filename,{code:'',converted:undefined,validated:undefined,edited:false,
              inline:f.inline && {...f.inline,candidate:undefined}});
            const parsed=await request('parse',input);
            const current=selection??f.inline?.selection??{
              files:[new File([source],filename)],zip:false,replacements:new Map<string,File>(),parameterize:true
            };
            const inline=await resolveInline(f,current,action==='convert',!!f.inline && !selection);
            const output=inline.candidate?.results.find(r=>r.source===filename)?.output;
            const code=inline.candidate?.files.find(o=>o.path===output)?.content??'';
            update(filename,{...clear,parsed,inline,code});
            if(!code || inline.candidate?.reviewRequired) review++;
          } else if (action === 'parse') {
            const parsed = await request('parse', input);
            update(filename, f.rescan==="validate" ? {parsed} : { parsed, ...clear });
          } else if (action === 'validate') {
            const validated = await request('validate', { ...input, generatedCode: f.code });
            update(filename, { validated, ...clear });
          } else {
            const converted = await request('convert', useAI ? {
              ...input, mode: 'ai-assisted', aiOptIn: true,
              dataClassification: f.sample ? 'synthetic' : 'approved-sanitized',
            } : { ...input, mode: 'deterministic', aiOptIn: false });
            if (!converted.complete) review++;
            update(filename, { converted, code: converted.generatedCode, validated: undefined, edited: false, ...clear });
            if (converted.modeWarnings.includes("AI_DISABLED") || converted.report.ai.warnings.includes('CONFIGURATION')) {
              setAI(false);
              setHealth(h => h && ({ ...h, capabilities: { ...h.capabilities, aiEnabled: false } }));
            }
          }
        } catch (e) {
          failed++;
          const message = e instanceof ApiError ? e.message : e instanceof DOMException && e.name === 'TimeoutError'
            ? 'The request timed out.' : 'Could not reach the backend. Check the local server and retry.';
          if (e instanceof TypeError) offline();
          if (e instanceof ApiError && e.findings?.length) {
            const output=action==="validate" && e.findings.some(item=>item.origin==="OUTPUT");
            update(filename,{inline:undefined,error:message,findings:e.findings,recovery:e.recovery,rescan:output?"validate":"parse",retry:undefined,
              validated:undefined,parsed:undefined,...(!output && {converted:undefined,code:"",edited:false})});
            setAI(false);
          } else update(filename, { error: message, retry: action });
        }
      }
      if (targets.length > 1) {
        setNotice(`${targets.length} files processed ? ${review} need review ? ${failed} failed. Select a file to inspect its result.`);
      }
    } finally {
      setBusy('');
    }
  }

  async function exportFile(kind: 'copy' | 'code' | 'report') {
    if (doc.rescan) return;
    const linked=doc.inline?.candidate?.results.find(f=>f.source===doc.filename);
    if ((!result?.complete || doc.error) && !window.confirm(acknowledgment)) return;
    try {
      if (kind === 'copy') {
        await navigator.clipboard.writeText(doc.code);
        setNotice('Code copied to the clipboard.');
      } else if(kind==='report' && linked?.validation){
        download(exportName(doc.filename,true),JSON.stringify({filename:doc.filename,revision:doc.inline?.inventory.revision,
          report:linked.validation,origins:linked.origins,runtimeVerification:'NOT_PERFORMED'},null,2));
      } else if (kind === 'report' && result) {
        download(exportName(doc.filename, true), JSON.stringify({
          filename: doc.filename, remediations:result.remediations, environmentExample:result.environmentExample, report: result.report, initialConversion: doc.edited ? doc.converted?.report : undefined,
        }, null, 2));
      } else download(exportName(doc.filename), doc.code);
    } catch {
      setNotice('Export failed. Check browser permissions and try again.');
    }
  }

  const blocked = !!busy || !doc.source.trim() || bytes(doc.source) > size;
  return <>
    <header><div className="wrap header">
      <Brand/><span className="subtitle">Migration workspace</span>
      <div className="connection"><i className={health ? 'online' : 'offline'}/>
        {health ? 'Backend online' : health === null ? 'Backend unavailable' : 'Connecting'}
        {health === null && <button className="link" disabled={!!busy} onClick={() => connect()}>Reconnect</button>}
      </div>
    </div></header>
    <main className="wrap">
      <div className="modes migration" role="group" aria-label="Migration mode">
        <button aria-pressed={!projectMode} onClick={() => setProjectMode(false)}>Single File Migration</button>
        <button disabled={!!busy} aria-pressed={projectMode} onClick={() => { setAI(false); setProjectMode(true); }}>Complete Project Migration</button>
      </div>
      {projectMode ? <Project aiEnabled={canAI}/> : <>
      <div className="toolbar">
        <input hidden type="file" multiple accept=".feature" ref={upload} aria-label="Feature files"
          onChange={e => { void add(Array.from(e.target.files ?? [])); e.target.value = ''; }}/>
        <button disabled={!!busy} onClick={() => upload.current?.click()}><Icon name="upload"/>Upload files</button>
        <div className="modes" role="group" aria-label="Conversion mode">
          <button disabled={!!busy} aria-pressed={!ai || sensitive} onClick={() => setAI(false)}><Icon name="code"/>Deterministic Only</button>
          <button disabled={!!busy || !canAI || sensitive} aria-pressed={ai && !sensitive} title={!canAI ? 'AI unavailable on this backend' : transmission}
            onClick={() => setAI(true)}><Icon name="ai"/>AI-Assisted</button>
        </div>
        <div className="actions">
          <label><input type="checkbox" checked={parameterize || !!doc.parameterize} disabled={!!busy} onChange={e=>{
            if(files.some(f=>f.edited)&& !window.confirm('Discard edited outputs and rescan the selected files?')) return;
            setParameterize(e.target.checked);setAI(false);setEditable(false);
            setFiles(files.map(({filename,source,sample,originalSource})=>({filename,source,sample,originalSource,code:''})));
          }}/> Parameterize sensitive literals</label>
          <button disabled={blocked} onClick={analyze} title="Scan and parameterize supported literals locally">Analyze</button>
          <button onClick={() => run('parse')} disabled={blocked}><Icon name="parse"/>Parse</button>
          {files.length > 1 && <button disabled={!!busy} onClick={() => run('convert', files)}>Convert all</button>}
          <button className="primary" onClick={() => run('convert')} disabled={blocked}>Convert<Icon name="arrow"/></button>
        </div>
      </div>
      {ai && !sensitive && <p className="banner">{transmission} Only use synthetic or approved sanitized data.</p>}
      {health === null && <p role="alert" className="banner error">Start the local backend on port 3000 and reconnect.</p>}
      {notice && <div className="banner" role="status">{notice}<button aria-label="Dismiss" onClick={() => setNotice('')}><Icon name="close"/></button></div>}
      <div className="filebar" aria-label="Open files">
        {files.map(f => <div className={'filetab ' + (f === doc ? 'active' : '')} key={f.filename}>
          <button aria-pressed={f === doc} onClick={() => switchTo(f.filename)}>
            <Icon name="file"/>{f.filename}{f.sample && <small>Sample</small>}
            {files.length > 1 && <small>{stateOf(f)}</small>}
          </button>
          <button disabled={!!busy} aria-label={'Close ' + f.filename} onClick={() => close(f.filename)}><Icon name="close"/></button>
        </div>)}
        <span className="status" role="status">{busy ? <><i className="spin"/>{busy}?</> :
          <><i className={result?.complete && !error ? 'online' : result || error ? 'amber' : ''}/>{status}</>}</span>
      </div>
      {error && <div role="alert" className="banner error">{error}
        {doc.retry && <button disabled={blocked} onClick={() => run(doc.retry!)}>Retry</button>}</div>}
      {doc.inline && !doc.rescan && <InlineDependencies doc={doc} busy={!!busy}
        change={selection=>void run(doc.inline?.pending?'convert':'parse',[doc],false,selection)}
        partial={()=>void run('convert',[doc],false,undefined,true)}/>}
      {!doc.inline && (doc.findings?.length || scan?.remediations?.length || (doc.parsed && (doc.parameterize || parameterize))) ?
        <Remediations items={scan?.remediations??[]} aiEnabled={canAI} disabled={!!busy}
          blockedFiles={doc.findings?.length?[doc.filename]:[]} blockedFindings={doc.findings?.length??0}
        go={r=>setJump({side:'source',line:r.sourceLine})}/> : null}

      {doc.inline && <details className="setup-more"><summary>Security checks and .env.example · {doc.inline.inventory.summary.blocked} blocked</summary><Remediations aiEnabled={false} disabled={!!busy}
        items={doc.inline.candidate?.remediations??doc.inline.inventory.files.flatMap(f=>f.remediations??[])} variables={doc.inline.candidate?.configuration.variables}
        blockedFiles={doc.inline.inventory.files.filter(f=>f.status==='SECURITY_BLOCKED').map(f=>f.path)}
        blockedFindings={doc.inline.inventory.files.reduce((n,f)=>n+(f.securityFindingCount??f.securityFindings.length),0)}
        go={r=>r.source===selected?setJump({side:'source',line:r.sourceLine}):setNotice('Review '+r.source+' at line '+r.sourceLine+' in your local copy.')}/></details>}
      {!!doc.converted?.securityNotices?.length && <SecurityFindings items={doc.converted.securityNotices} limit={100}/>}
      {doc.findings?.length ? <SecurityFindings recovery={doc.recovery} items={doc.findings} limit={100} go={f=>{
        const side=f.origin==="OUTPUT"?"output":"source";
        if (side==="output" && doc.code) setEditable(true);
        setJump({side,line:f.line});
      }}/> : null}
      {!busy && doc.rescan==='parse' && doc.findings && <SyntheticRecovery key={doc.filename}
        source={doc.source} findings={doc.findings} recovery={doc.recovery} busy={!!busy} apply={recover}/>}
      {doc.originalSource!==undefined && <button disabled={!!busy} onClick={()=>{
        if(window.confirm('Discard changes and results and rescan the original source?')) recover(doc.originalSource!,true);
      }}>Restore original source</button>}
      {doc.rescan && <div className="toolbar">
        <span>Edit the local {doc.rescan==="validate"?"output":"source"} and recheck it before continuing.</span>
        <button disabled={blocked} onClick={()=>run(doc.rescan!,[doc],false)}>Rescan {doc.rescan==="validate"?"output":"source"}</button>
      </div>}
      {doc.parsed && <div className="banner">Parsed {doc.parsed.summary.scenarios} scenarios · {doc.parsed.summary.steps} steps · {doc.parsed.diagnostics.length} warnings
        {doc.parsed.diagnostics.map(d => <button key={d.line} onClick={() => setJump({ side: 'source', line: d.line })}>Unknown step L{d.line}</button>)}
      </div>}
      <div className="panes">
        <Suspense fallback={<p className="loading">Loading local editors?</p>}>
          <section><div className="pane-head"><b className="gherkin">K</b>Karate <span>Source</span>
            <small>{doc.source.split('\n').length} lines</small></div>
            <Editor key={'in-' + selected} side="source" readOnly={!!busy} value={doc.source} jump={jump}
              onChange={source => {
                update(selected, { source, inline:undefined, sample: false, findings:undefined,recovery:undefined, rescan:doc.rescan?"parse":undefined, parsed: undefined, code: '', converted: undefined,
                  validated: undefined, edited: false, error: undefined, retry: undefined });
                setEditable(false); setTab('Summary'); setJump(undefined); setNotice('');
              }}/>
          </section>
          <section><div className="pane-head"><b className="ts">TS</b>Playwright <span>TypeScript</span>
            <div className="tools">
              {doc.edited && <button disabled={!!busy || !doc.code.trim()} onClick={() => run('validate')}>Revalidate</button>}
              <button disabled={!doc.converted || !!busy} onClick={() => setEditable(!editable)}>
                <Icon name={editable ? 'lock' : 'edit'}/>{editable ? 'Lock' : 'Edit'}</button>
              <button disabled={!doc.code || !!busy || !!doc.rescan} onClick={() => exportFile('copy')}><Icon name="copy"/>Copy</button>
              <button disabled={!doc.code || !!busy || !!doc.rescan} onClick={() => exportFile('code')}><Icon name="download"/>Download</button>
            </div>
          </div>
          <Editor key={'out-' + selected} side="output" readOnly={!!busy || !editable} jump={jump}
            diagnostics={result?.report.typescript.diagnostics} value={doc.code}
            onChange={code => {
              update(selected, { code, edited: true, findings:undefined,recovery:undefined, validated: undefined, error: undefined, retry: undefined });
              setJump(undefined); setTab('Summary'); setNotice('');
            }}/>
          {!doc.code && !editable && <div className="placeholder">Converted TypeScript will appear here.</div>}
          </section>
        </Suspense>
      </div>
      {info && <p className="banner">{info}</p>}
      <Review doc={doc} tab={tab} select={setTab} jump={setJump} onReport={() => exportFile('report')}/>
      </>}
    </main>
  </>;
}
