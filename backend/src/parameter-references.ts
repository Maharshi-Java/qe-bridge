import {assertionMappings,execution,parseKarate,projectLiteral,type StepConversion} from '@qe-bridge/conversion-core';

export type ParameterReference = Pick<StepConversion,
  'stepId'|'line'|'scenarioId'|'executionId'|'examplesRowId'|'command'> & {assertionId?:string};

type Binding = {variable:string; field:string};

// Track explicit reads only. A field read must not inherit sibling parameters.
function reads(text:string, scope:Map<string,Binding[]>) {
  const reference=(name:string):Binding[]=>{
    const [root,...parts]=name.split('.');
    const field=parts.join('.');
    const all=scope.get(root)??[];
    if(!field) return all;
    return all.filter(b=>b.field===field || b.field.startsWith(field+'.'))
      .map(b=>({...b,field:b.field.slice(field.length+1)}));
  };
  const direct=/^(?:['"](?:Bearer|Basic) ['"]\s*\+\s*)?([a-zA-Z_]\w*(?:\.\w+)*)$/.exec(text);
  if(direct) return reference(direct[1]);
  const bindings:Binding[]=[];
  function walk(value:unknown,path:string,depth:number) {
    if(depth>32 || bindings.length>512) throw new RangeError();
    if(typeof value==='string') {
      const embedded=/^#\(\s*([a-zA-Z_]\w*(?:\.\w+)*)\s*\)$/.exec(value);
      if(embedded) for(const b of reference(embedded[1]))
        bindings.push({variable:b.variable,field:[path,b.field].filter(Boolean).join('.')});
    } else if(value && typeof value==='object') {
      for(const [key,child] of Object.entries(value))
        walk(child,path?path+'.'+key:key,depth+1);
    }
  }
  try { walk(projectLiteral(text),'',0); } catch (e) { if(e instanceof RangeError) throw e; return []; }
  return bindings;
}

// Use the same Background expansion, row IDs and assertion IDs as the converter.
// Never return step text or Examples values from this index.
export function parameterReferences(path:string,source:string,names:string[]) {
  try { return collect(path,source,names); } catch { return undefined; }
}

function collect(path:string,source:string,names:string[]) {
  const index=new Map(names.map(name=>[name,[] as ParameterReference[]]));
  if(!/\.feature$/i.test(path)) return index;
  const parsed=parseKarate(source);
  if(!parsed.ok) return;
  const feature=parsed.feature;
  let work=0, expanded=0;
  for(const scenario of feature.scenarios) {
    const cases=scenario.examples.flatMap(ex=>ex.rows.map(row=>({ex,row})));
    const steps=[...(feature.background?.steps??[]),...scenario.steps];
    const text=steps.map(s=>s.text+'\n'+(s.docString?.content??'')).join('\n')+scenario.name;
    const placeholders=text.match(/<[\w.-]+>/g)?.length??0;
    for(const entry of cases.length?cases:[undefined]) {
      work+=steps.length+1;
      expanded+=text.length+placeholders*(entry?.row.cells.reduce((max,c)=>Math.max(max,c.length),0)??0);
      if(work>5000 || expanded>1048576) return;
      const run=execution(feature,scenario,path,entry?.ex,entry?.row);
      if(run.detail.reason) return;
      const scope=new Map(names.map(variable=>[variable,[{variable,field:''}]]));
      const assertions=new Map(assertionMappings(run.steps).map(a=>[a.stepId,a.assertionId]));
      for(const step of run.steps) {
        const {stepId,line,executionId,scenarioId,examplesRowId,command,resolvedText}=step;
        const assignment=/^(def|param|header)\s+([\w.-]+)\s*=\s*(.*)$/.exec(resolvedText);
        const comparison=/^(?:match|assert)\s+(.+?)\s*(?:==|!=|\s+contains(?: deep)?\s+)\s*(.*)$/.exec(resolvedText);
        const rhs=step.resolvedDocString??assignment?.[3]??comparison?.[2]??resolvedText.slice(command.length).trim();
        const bindings=reads(rhs,scope);
        if(bindings.length>512 || bindings.some(b=>b.field.length>1024)) return;
        if(assignment?.[1]==='def') scope.set(assignment[2],bindings);
        const uses=new Set(bindings.map(b=>b.variable));
        if(comparison) for(const b of reads(comparison[1].trim(),scope)) uses.add(b.variable);
        for(const name of uses) index.get(name)?.push({stepId,line,executionId,scenarioId,examplesRowId,command,
          assertionId:assertions.get(stepId)});
      }
    }
  }
  return index;
}
