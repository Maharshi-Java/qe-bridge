import type { UnresolvedItem } from '@qe-bridge/conversion-core';
import {groupIssues,guidance} from './diagnostics';

type Props = {
  items:UnresolvedItem[];
  title:(item:UnresolvedItem)=>string|undefined;
  decision:(item:UnresolvedItem)=>{label:string;reason?:string};
  jump:(line:number)=>void;
};

export function IssueGroups({items,title,decision,jump}:Props){
  const groups=groupIssues(items);
  function finding(item:UnresolvedItem, primary=false){
    const ai=decision(item);
    const [kind,action]=guidance(item);
    return <div key={item.id} className="finding">
      <div className="issue-title">
        {primary && <><span className="badge UNSUPPORTED">{kind}</span><strong>{title(item)??'Feature'}</strong></>}
        <span>{item.filename}</span>
        {item.sourceLine && <button className="link" onClick={()=>jump(item.sourceLine!)}>L{item.sourceLine}</button>}
        {item.examplesLine && <button className="link" onClick={()=>jump(item.examplesLine!)}>Examples L{item.examplesLine}</button>}
        <small>{ai.label}</small>
      </div>
      {item.originalSyntax && <code>{item.originalSyntax}</code>}
      <p>{item.reason}</p>
      {primary && <p className="next-action"><b>Manual action</b> {action}</p>}
      {(primary || ai.reason) && <p>AI {item.aiEligible?'eligible':'ineligible'} · {item.eligibilityReason} {ai.reason}</p>}
      <details><summary>Technical details</summary>
        <p>{item.conversionStatus} · {item.category} · {item.requiredBehavior}</p>
        {!primary && <p>{item.eligibilityReason}</p>}
        <small>{item.id}</small>
      </details>
    </div>;
  }
  if(!items.length) return null;
  return <div className="issues">
    <p className="issue-count">{groups.length} {groups.length===1?'issue':'issues'} to review · {items.length-groups.length} dependent findings</p>
    {groups.map(({root,affected})=><article key={root.id}>
      {finding(root,true)}
      {!!affected.length && <details className="affected">
        <summary>{affected.length} affected {affected.length===1?'step':'steps'} · Review after L{root.sourceLine}</summary>
        {affected.map(item=>finding(item))}
      </details>}
    </article>)}
  </div>;
}

