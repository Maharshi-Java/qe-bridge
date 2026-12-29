import {useState} from 'react';
import type {DetailedFinding} from '../../backend/src/security-findings';

type Props = {
  source:string; findings:DetailedFinding[]; busy:boolean;
  recovery?:import('../../backend/src/parameterize').Recovery;
  apply:(source:string)=>void;
};

// Offer edits only at locations already reported by the backend scanner.
export function suggestions(source:string,findings:DetailedFinding[]) {
  const lines=source.split(/\r\n?|\n/);
  const docLines=new Set<number>();
  let inside=false;
  lines.forEach((line,i)=>{
    if(inside) docLines.add(i+1);
    if(/^\s*"""/.test(line)) inside=!inside;
  });
  return findings.flatMap(f=>{
    if(docLines.has(f.line)||f.origin!=='INPUT'||!f.blocking||f.risk==='HIGH_RISK_PATTERN'||
      findings.filter(other=>other.line===f.line).length!==1) return [];
    const text=lines[f.line-1]??'';
    const title=/^(\s*(?:(?:Feature|Scenario|Background):|#)\s*)([^<>]+)$/.exec(text);
    if(title && f.pattern==='AUTH_SCHEME')
      return [{line:f.line,kind:'Whole label or comment',prefix:title[1],suffix:'',example:'Authorization checks '+f.line}];
    const literal=/^(\s*(?:\*|Given|And|But)\s+(?:def\s+\w+|header\s+Authorization)\s*=\s*)(['"])([^'"\\#<>]+)\2\s*$/i.exec(text);
    if(!literal) return [];
    const scheme=/^(Bearer|Basic) /i.exec(literal[3]);
    if(scheme?.[1].toLowerCase()==='basic') return [];
    const example=f.pattern==='EMAIL'?'signup'+f.line+'@example.invalid':
      f.category==='PASSWORD'?'SYNTHETIC_PASSWORD_'+f.line:
      f.category==='TOKEN' && scheme?'Bearer invalid-demo-'+f.line:'';
    if(!example) return [];
    return [{line:f.line,kind:f.category,prefix:literal[1]+literal[2],suffix:literal[2],example}];
  });
}

export function SyntheticRecovery({source,findings,busy,apply,recovery}:Props) {
  const choices=suggestions(source,findings);
  const [values,setValues]=useState<Record<number,string>>({});
  const fixture=findings.some(f=>f.pattern==='INVALID_TOKEN_FIXTURE') ||
    recovery?.some(r=>r.pattern==='INVALID_TOKEN_FIXTURE');
  if(!choices.length&&!fixture) return null;
  const selected=choices.filter(c=>values[c.line]!==undefined);
  const valid=selected.every(c=>/^[a-zA-Z0-9][a-zA-Z0-9 @._+-]{0,79}$/.test(values[c.line]) &&
    (c.kind!=='TOKEN'||/^Bearer invalid-[\w.-]+$/.test(values[c.line])));
  function submit(){
    const parts=source.split(/(\r\n?|\n)/);
    for(const c of selected) parts[2*(c.line-1)]=c.prefix+values[c.line]+c.suffix;
    apply(parts.join(''));
  }
  return <section className="convert-panel" aria-label="Synthetic replacements">
    <h3>Review a local copy</h3>
    <p>Choose individual replacements or keep the original data for automatic parameterization.
      Use approved fictional data only. Never enter credentials. This enables parameterization for the current file or entire folder and resets prior results. Rescanning sends the working copy to the local backend.</p>
    {fixture && <p>Keep the invalid-token row unchanged. Supported Examples headers become required environment variables.
      Supply an intentionally invalid header locally and review the expected rejection.</p>}
    {choices.map(c=><div key={c.line}>
      <label><input type="checkbox" disabled={busy} checked={values[c.line]!==undefined}
        onChange={e=>{const next={...values};if(e.target.checked) next[c.line]=c.example;else delete next[c.line];setValues(next);}}/>
        Replace L{c.line} · {c.kind}</label>{' '}
      {values[c.line]===undefined?<code>{c.example}</code>:<label>Proposed text
        <input aria-label={'Replacement L'+c.line} autoComplete="off" spellCheck={false} maxLength={80}
          disabled={busy} value={values[c.line]} onChange={e=>setValues({...values,[c.line]:e.target.value})}/>
      </label>}
    </div>)}
    {!valid && <p role="alert">Use plain synthetic text without quotes or expressions. Negative tokens must start with Bearer invalid-.</p>}
    {selected.length>0 && <p>Preview {selected.map(c=>'L'+c.line+' → '+values[c.line]).join(' · ')}.
      Check references, scenario selectors and expected results. Other literals and assertions stay unchanged.
      Parameterized values still require local configuration.</p>}
    <button disabled={busy||!valid} onClick={submit}>{selected.length?'Apply and rescan':'Parameterize and rescan'}</button>
  </section>;
}
