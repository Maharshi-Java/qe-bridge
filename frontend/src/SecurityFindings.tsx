import {useState} from 'react';
import {download} from './api';
import type { DetailedFinding } from '../../backend/src/security-findings';

export function SecurityFindings({items,go,limit,recovery}:{recovery?:import('../../backend/src/parameterize').Recovery;items:DetailedFinding[];go?:(finding:DetailedFinding)=>void;limit:number}) {
  return <section className="convert-panel" aria-label="Security findings" style={{overflowWrap:'anywhere'}}>
    <h3>Security findings ({items.length})</h3>
    {items.every(i=>i.stage==='OUTPUT')?<p>Generated output blocked. Check the reported output lines and revalidate before continuing.</p>:
      items.every(i=>!i.blocking)?<p>Provider output rejected. Only the retained conversion is available.</p>:<p>These patterns require review even in synthetic data. Values are hidden. Local processing of this content,
      Groq transmission and project export are blocked. Runtime use is not authorized.</p>}
    {!!recovery?.length && <div>
      <b>Local replacements · file still blocked</b>
      <p>Correct the remaining findings below. Rescanning rebuilds these mappings from your local copy. No unsafe draft was returned.</p>
      {recovery.map(r=><div key={r.id}>L{r.sourceLine} · {r.status} · <code>{r.variable}</code></div>)}
    </div>}
    {items.length>=limit && <p>Showing up to {limit} findings. Rescan after corrections to check the remaining content.</p>}
    <div style={{maxHeight:320,overflow:'auto'}}>{items.map(f=><article key={f.id}>
      <b>{f.category} · {f.severity} · {f.status} {f.remediationStatus?.replaceAll('_',' ')}</b>{' '}
      {go && f.line>0 && ['INPUT','OUTPUT'].includes(f.origin)
        ? <button className="link" onClick={()=>go(f)}>{f.filename} · {f.origin} L{f.line}</button>
        : <span>{f.filename} · {f.origin}</span>}
      <p>{f.risk.replaceAll("_"," ")}{f.declaredClassification!=="unspecified" && " · Declared "+f.declaredClassification}</p>
      <p>{f.reason} <code>{f.excerpt}</code></p>
      <p>{f.stage} · {f.recoveryAction?.replaceAll('_',' ')} · {f.action}</p><small>{f.id}</small>
    </article>)}</div>
  </section>;
}


type Item = import('../../backend/src/parameterize').Remediation;

interface RemediationProps {
  items: Item[];
  go: (item: Item) => void;
  blockedFiles: string[];
  blockedFindings: number;
  project?: boolean;
  variables?: string[];
  disabled?: boolean;
  aiEnabled: boolean;
}

// Build from names only. Never copy an editable file's contents into the template.
export function environmentTemplate(names: string[]) {
  if (names.some(name => !/^[A-Z_][A-Z0-9_]*$/.test(name))) return '';
  return [...new Set(names)].map(name => name + '=\n').join('');
}

function Template({text, disabled}: {text:string; disabled?:boolean}) {
  const [feedback, setFeedback] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback('Template copied.');
    } catch {
      setFeedback('Clipboard unavailable. Select the text or download the template.');
    }
  }
  return <div>
    <h4>Environment configuration</h4>
    <p>Tests read these names from the environment so sensitive values stay out of shared code.
      No values are needed for migration.</p>
    <pre aria-label="Environment template">{text}</pre>
    <div className="template-actions">
      <button disabled={disabled} onClick={copy}>Copy Template</button>
      <button disabled={disabled} onClick={() => {
        download('.env.example', text);
        setFeedback('Download requested. If the browser drops the leading dot, rename the file to .env.example.');
      }}>Download .env.example</button>
    </div>
    <small role="status">{feedback}</small>
    <p>For authorized testing, copy <code>.env.example</code> to <code>.env</code> locally.
      Fill only the private copy and load it into your test process. Playwright does not load it automatically.
      Never upload or commit <code>.env</code>. It stays out of the export.</p>
  </div>;
}

export function Remediations({items,go,blockedFiles,blockedFindings,project,variables,disabled,aiEnabled}: RemediationProps) {
  const blocked = blockedFiles.length > 0;
  const reviewFiles = new Set([...blockedFiles, ...items.filter(i=>i.reviewRequired).map(i=>i.source)]);
  const automatic = items.filter(i=>i.status==='PARAMETERIZED').length;
  const template = environmentTemplate(variables ?? items.map(i=>i.variable));
  const local = blocked ? project ? 'Eligible files only' : 'Blocked' : 'Allowed locally';
  const groq = items.length || (blocked && !project) ? 'Blocked' :
    aiEnabled ? 'Eligible items with consent only' : 'Unavailable';
  return <section className="convert-panel remediation" aria-label="Security remediation">
    <h3>Security remediation</h3>
    <div className="remediation-counts">
      <span>Findings <b>{items.length+blockedFindings}{!project && blockedFindings>=100 ? '+' : ''}</b></span>
      <span>Parameterized <b>{automatic}</b></span>
      <span>Files to review <b>{reviewFiles.size}</b></span>
      <span>Blocked files <b>{blockedFiles.length}</b></span>
    </div>
    {blocked && <p className="banner error">{project ? 'Select a blocked file below to correct it. Other eligible files can continue.' :
      'Correct the findings below and rescan this file.'}</p>}
    {!items.length && !blocked && <p>No sensitive literals detected. No data parameters needed.</p>}
    <div className="remediation-columns">
      {!!items.length && <div>
        <h4>Review replacements</h4>
        <p>Check each source location and confirm which tests share a value.
          Repeated references to one declaration use the same name.</p>
        <div className="remediation-list">{items.map(r=><article key={r.id}>
          <button className="link" disabled={disabled} onClick={()=>go(r)}>{r.source} L{r.sourceLine}</button>
          {' '}{r.category.replaceAll('_',' ')} {r.excerpt}
          <div><code>{r.variable}</code></div>
          <small>{r.status==='PARAMETERIZED'?'Parameterized':'Manual correction required'} · {r.relationship}</small>
          {r.reviewReason==='CONFIRM_RELATIONSHIP' && <p>Review repeated text. Separate bindings were kept independent.</p>}
          {!!r.references?.length && <details>
            <summary>{r.references.length} scoped references across {new Set(r.references.map(ref=>ref.executionId)).size} executions</summary>
            {r.references.map(ref=><div key={ref.executionId+':'+ref.stepId}>
              <button className="link" disabled={disabled} onClick={()=>go({...r,sourceLine:ref.line})}>
                L{ref.line} {ref.assertionId?'assertion':ref.command}
              </button> {ref.executionId}
            </div>)}
          </details>}
          {r.generated.length>0 && <div><small>{r.generated.map(g=>g.path+' L'+g.line).join(', ')}</small></div>}
        </article>)}</div>
      </div>}
      {template && <div>
        {project && !variables && <small>Data parameters only. Convert Project adds destination and setup names.</small>}
        <Template key={template} text={template} disabled={disabled}/>
      </div>}
    </div>
    <div className="checks">
      <span>Parsing · {local}</span><span>Deterministic conversion · {local}</span>
      <span>Groq {groq.toLowerCase()}</span>
      <span>Project export · {blocked?'Blocked':project?'Subject to validation and review gates':'Project mode only'}</span>
      <span>Runtime · Not authorized</span>
    </div>
  </section>;
}
