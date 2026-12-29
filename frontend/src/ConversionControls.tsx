import { IssueGroups } from './IssueGroups';
import { lazy, Suspense, useState } from 'react';
import { api, download, exportName } from './api';
import type { Candidate, ConversionRequest } from '../../backend/src/convert-project';
import type { Output, Profile, Settings } from '../../backend/src/profiles';
import type { ProjectRequest } from '../../backend/src/project-policy';

const Editor = lazy(() => import('./Editor'));
type Props = {
  locate: (path:string,line:number)=>void;
  enabled: boolean; busy: boolean; revision: string;
  pack: () => Promise<ProjectRequest>;
  setBusy: (message: string) => void; setError: (message: string) => void;
  result?: Candidate; update: (candidate?: Candidate) => void;
};

export function ConversionControls({ locate, enabled, busy, revision, pack, setBusy, setError, result, update }: Props) {
  const [profile, setProfile] = useState<Profile>('standard');
  const [settings, setSettings] = useState<Partial<Settings>>({});
  const [ai, setAI] = useState(false);
  function customize(key: keyof Settings, value: string) {
    const changed = { ...settings, [key]: value };
    if (!value) delete changed[key];
    setSettings(changed);
    update();
  }
  async function convert() {
    if (ai && (!enabled || !window.confirm('Eligible unresolved assertions from independent features may be sent to the approved Groq provider. Confirm all files are synthetic or approved sanitized content.'))) return;
    setBusy('Converting project');
    setError('');
    update();
    try {
      const body: ConversionRequest = { project: await pack(), revision, profile, settings,
        ...(ai ? { mode: 'ai-assisted', aiOptIn: true, dataClassification: 'approved-sanitized' } as const
          : { mode: 'deterministic' } as const) };
      const res = await fetch(api + 'project/convert', {
        method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(120000),
      });
      const response = await res.json();
      if (!res.ok || !response.ok || response.candidate?.revision !== revision) {
        const messages: Record<string,string> = {
          STALE_PROJECT: 'Source changed. Import and analyze again.',
          OUTPUT_COLLISION: 'Generated paths collide. Adjust naming or directories.',
          SECURITY_REVIEW: 'Output blocked by security checks.',
          TOO_LARGE: 'Conversion exceeds project workload limits.',
          INVALID_PROFILE: 'Use safe, relative profile directories and supported options.',
        };
        setError(messages[response.error?.code] ?? 'Project conversion failed. Check the inventory and retry.');
        return;
      }
      update(response.candidate);
    } catch {
      setError('Unable to convert. Check the local backend and retry.');
    } finally { setBusy(''); }
  }
  return <fieldset className="convert-panel" disabled={busy}>
    <legend>Playwright candidate · Original conversion results</legend>
    <div className="toolbar">
      <label>Framework profile <select value={profile} onChange={e => { setProfile(e.target.value as Profile); update(); }}>
        <option value="standard">Standard Playwright</option>
        <option value="api-client">API Client Architecture</option>
        <option value="fixture">Fixture-Based Architecture</option>
      </select></label>
      <div className="modes">
        <button aria-pressed={!ai} onClick={() => { setAI(false); update(); }}>Deterministic Only</button>
        <button disabled={!enabled} aria-pressed={ai} onClick={() => { setAI(true); update(); }}>AI-Assisted</button>
      </div>
      <button className="primary" onClick={convert}>Convert Project</button>
    </div>
    <details><summary>Directories and conventions</summary>
      <div className="toolbar">
        {(['testDir','helperDir','fixtureDir','clientDir','dataDir'] as const).map((key,i) =>
          <label key={key}>{['Tests','Helpers','Fixtures','Clients','Test data'][i]}
            <input value={settings[key] ?? ''} placeholder={[profile === 'api-client' ? 'tests/api' : 'tests','helpers','fixtures','clients','test-data'][i]}
              onChange={e => customize(key, e.target.value)}/>
          </label>)}
        <label>Imports <select value={settings.imports} onChange={e => customize('imports', e.target.value)}>
          <option value="extensionless">Relative</option><option value="js">Relative .js</option></select></label>
        <label>Naming <select value={settings.naming} onChange={e => customize('naming', e.target.value)}>
          <option value="preserve">Preserve</option><option value="kebab">Kebab case</option></select></label>
      </div>
    </details>
    {result && <>
      <p className="banner">{result.status} · Review required · {result.preliminary.syntaxAndLinksValid ? 'Preliminary syntax and links passed' : 'Preliminary checks failed'} · Runtime behavior unverified</p>
      <div className="counts">{Object.entries(result.summary).map(([k,v]) =>
        <span key={k}>{k.replace(/[A-Z]/g, m => ' ' + m.toLowerCase())} <b>{v}</b></span>)}</div>
      <details open><summary>Feature results and blockers</summary>
        {result.results.map(f => <div key={f.source}>
          <b>{f.source}</b> · {f.status} {f.output && ' → ' + f.output} {f.reason}
          {f.migrationState==='QUARANTINED' && <p className="warn">Security block · Correct the local file and rescan it under Security findings.</p>}
          {f.migrationState==='DEPENDENCY_BLOCKED' && <p className="warn">Dependency block · Review the dependency mappings below, correct required files and analyze again.</p>}
          {f.migrationState==='PARSE_FAILED' && <p className="warn">Karate syntax · Check parsing errors in the source file before converting again.</p>}
          {f.validation && ' · File validation ' + f.validation.status}
          {[...(f.modeWarnings ?? []), ...(f.ai?.warnings ?? [])].map(w => <span key={w}> · {w}</span>)}
          {f.validation && <IssueGroups items={f.validation.unresolvedItems}
            title={item=>f.mappings?.scenarios.find(s=>s.executionId===item.executionId)?.title}
            jump={line=>locate(f.source,line)}
            decision={item=>{
              const rejected=f.ai?.rejected.find(r=>r.itemId===item.id);
              return {label:rejected?'AI rejected':f.ai?.attempted?'Remaining unresolved':'Deterministic unresolved',reason:rejected?.reason};
            }}/>}
        </div>)}
        {result.issues.map((f,i) => <div key={i}>{f.source} · {f.reason}</div>)}
        {result.preliminary.issues.map((f,i) => <div key={i}>{f.path} · {f.reason}</div>)}
      </details>
      <details><summary>Dependency mappings · {result.unresolved.length} unresolved</summary>
        {result.dependencies.map(d => <div key={d.id}>{d.source} <button className="link" onClick={()=>locate(d.source,d.line)}>L{d.line}</button> · {d.operation} · {d.status} · {d.generated ?? d.target} {d.reason}</div>)}
      </details>
      <details><summary>Configuration mappings</summary>
        {result.configuration.destinations.map(d => <div key={d.source + d.line}>{d.source} L{d.line} → {d.variable}</div>)}
        {result.configuration.environmentMappings.map((m,i)=><div key={i}>{m.source} · {m.name} → {m.variable??'Manual mapping required'}</div>)}
        <p>See Security remediation for the current environment template.</p>
      </details>
    </>}
  </fieldset>;
}

export function GeneratedPreview({ file, edit, jump, busy }: { file: Output; edit:(value:string)=>void; jump?:import("./Editor").Jump; busy:boolean }) {
  const [editing,setEditing] = useState(false);
  const [message, setMessage] = useState('');
  async function exportTest(copy: boolean) {
    if (!window.confirm('This is a candidate file. It may require dependencies, manual migration and review. Continue?')) return;
    try {
      if (copy) await navigator.clipboard.writeText(file.content);
      else download(exportName(file.sources[0].split('/').pop()!), file.content);
      setMessage(copy ? 'Test copied' : 'Download requested');
    } catch { setMessage('Could not export this test. Check browser permissions.'); }
  }
  return <section><h4>{file.path} · {file.origin}</h4>
    <button disabled={busy} onClick={()=>setEditing(!editing)}>{editing ? "Lock file" : "Edit generated file"}</button>
    <Suspense fallback="Loading preview…">
      <Editor key={file.path} side="output" jump={jump} readOnly={busy || !editing} value={file.content} onChange={edit}/>
    </Suspense>
    {file.kind === 'TEST' && <div className="toolbar">
      <button onClick={() => exportTest(true)}>Copy test</button>
      <button onClick={() => exportTest(false)}>Download test</button>
      <span role="status">{message}</span>
    </div>}
    <p>Source · {file.sources.join(', ') || 'Framework template'}</p>
  </section>;
}
