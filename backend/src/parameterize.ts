import {staticConfig} from './static-config.js';
import {createHash} from 'node:crypto';
import {excluded, projectLimits} from './project-policy.js';
import {parameterReferences,type ParameterReference} from './parameter-references.js';
import {identifyFeature,parseKarate,projectLiteral,scanSecrets,type SecurityFinding} from '@qe-bridge/conversion-core';

export interface Remediation {
  id:string; source:string; sourceLine:number; stepId?:string; scope:string;
  category:SecurityFinding['category']; variable:string; relationship:string;
  status:'PARAMETERIZED'|'MANUAL_REVIEW_REQUIRED'; reviewRequired:true;
  remediation:'REPLACED';
  excerpt:'[REDACTED]'; generated:{path:string;line:number}[];
  policy:{parse:'LOCAL';conversion:'LOCAL';groq:'BLOCKED';export:'RECHECK';runtime:'NOT_AUTHORIZED'};
  binding?:string;
  references?:ParameterReference[];
  reviewReason?:'CONFIRM_RELATIONSHIP'|'CONFIRM_CONFIGURATION';
}

export function locate(items:Remediation[], files:{path:string;content:string}[]) {
  const byName=new Map(items.map(i=>[i.variable,i]));
  for(const r of items) r.generated=[];
  for(const file of files) {
    if(!file.path.endsWith('.ts') || file.path==='playwright.config.ts') continue;
    file.content.split('\n').forEach((line,i)=>{
      for(const m of line.matchAll(/process\.env\.(TEST_\w+)/g)) byName.get(m[1])?.generated.push({path:file.path,line:i+1});
    });
  }
  for(const item of items) item.status=item.generated.length?'PARAMETERIZED':'MANUAL_REVIEW_REQUIRED';
  return items;
}

// Work on a line-preserving copy. Only replace complete, plain string values
// in parsed steps, supported Examples cells and static data declarations.
export function parameterize(path:string,source:string) {
  const plan=analyzeParameters(path,source);
  if(plan.status!=='PARAMETERIZED') return;
  return {source:plan.source,items:plan.items};
}

function transform(path:string,source:string,repeated:Set<string>) {
  const feature=/\.feature$/i.test(path), json=/\.json$/i.test(path);
  const config=/\.js$/i.test(path);
  const globalConfig=/(?:^|\/)karate-config\.js$/i.test(path);
  if(!feature&&!json&&!config || source.length>projectLimits.file) return;
  const lines=source.split(/\r\n?|\n/);
  const endings=source.match(/\r\n?|\n/g)??[];
  const reserved=new Set(source.match(/\bTEST_[A-Z0-9_]+\b/g)??[]);
  // Only bind straight-line configuration with a single returned object.
  if(config && !staticConfig(source)) return;
  const contexts=new Map<number,{scope:string;stepId?:string;cells?:string[];uses?:Map<string,{key:string;stepId:string;object?:boolean}>;json?:boolean}>();
  if(feature) {
    const parsed=parseKarate(source);
    if(!parsed.ok) return;
    const f=identifyFeature(parsed.feature,path);
    for(const s of [f.background,...f.scenarios]) {
      if(!s) continue;
      const scope='scenarioId' in s ? String(s.scenarioId) : f.featureId+':background';
      for(const step of s.steps) {
        if(!['def','request','header','param'].includes(step.command)) continue;
        // Reject operators and partial expressions outside a structured literal.
        // A linked call may carry a complete object as its final argument.
        const value=step.docString?.content ?? step.text.replace(/^(?:(?:def|header|param)\s+[\w.-]+\s*=\s*|request\s+)/,'');
        const argument=/^(?:call(?:once)?\s+read\([^)]*\)\s+|karate\.call\([^,]+,\s*)(\{.*\})\)?$/.exec(value);
        try { projectLiteral(argument?.[1]??value); } catch {
          if(!/^def\s+\w*password\s*=\s*[a-zA-Z_]\w*\s*\+\s*(['"])[^'"\\]+\1$/i.test(step.text)) continue;
        }
        const ref={scope,stepId:step.stepId};
        contexts.set(step.line,ref);
        if(step.docString && ['request','def'].includes(step.command))
          step.docString.content.split('\n').forEach((_,i)=>contexts.set(step.docString!.line+i+1,{...ref,json:true}));
      }
    }
    for(const scenario of f.scenarios) {
      const unsafeCells=new Set<string>();
      const uses=new Map<string,{key:string;stepId:string;object?:boolean}>();
      for(const step of scenario.steps) {
        const text=step.text+'\n'+(step.docString?.content??'');
        // A complete Examples cell can provide a JSON object to a def or request.
        const objectCell=/^(?:def\s+\w+\s*=\s*|request\s+)<(\w+)>$/.exec(step.text);
        if(!objectCell) {
          const rest=text.replace(/(['"])<\w+>\1/g,'');
          for(const m of rest.matchAll(/<(\w+)>/g)) unsafeCells.add(m[1]);
        }
        if(objectCell) uses.set(objectCell[1],{key:objectCell[1],stepId:step.stepId,object:true});
        for(const m of text.matchAll(/(?:([\w.-]+)["']?\s*[:=]\s*)?(['"])<(\w+)>\2/g)) {
          const key=m[1]??m[3];
          if(!uses.has(m[3])||scanSecrets(key+' = "x"').length) uses.set(m[3],{key,stepId:step.stepId});
        }
      }
      for(const m of scenario.name.matchAll(/<(\w+)>/g)) unsafeCells.add(m[1]);
      for(const key of unsafeCells) uses.delete(key);
      for(const ex of scenario.examples) {
        const cells=ex.header?.cells;
        if(!cells || new Set(cells).size!==cells.length || cells.some(c=>!/^[A-Za-z_]\w*$/.test(c))) continue;
        for(const row of ex.rows) contexts.set(row.line,{scope:row.examplesRowId,cells,uses});
      }
    }
  }
  if(json) {
    if(/#\(|\\u/.test(source)) return;
    try {JSON.parse(source);} catch {return;}
  }
  const items:Remediation[]=[];
  const raw=new Map<string,string>();
  const originals=new Map<string,string>();
  const file=createHash('sha256').update(path).digest('hex').slice(0,14).toUpperCase();
  for(let i=0;i<lines.length;i++) {
    const n=i+1, line=lines[i], ctx=contexts.get(n);
    if(!ctx&&!config&&!json) continue;
    if(items.length>128) return;
    if(line.length>8192) return;
    let ordinal=0;
    function replace(value:string,key:string,binding?:string,stepId=ctx?.stepId) {
      if(!value || /[\\#<>]/.test(value)) return;
      const found=scanSecrets((key ? key+' = ' : '')+JSON.stringify(value));
      if(!found.length||found.some(f=>f.pattern==='KEY_SIGNATURE'||['PRIVATE_KEY','ENVIRONMENT','CONFIGURED'].includes(f.category))) return;
      const category=found[0].category;
      if(found[0].pattern==='AUTH_SCHEME' && !/^authorization$/i.test(key)) return;
      const name=found[0].pattern==='EMAIL'?'EMAIL':/cookie$/i.test(key)?'COOKIE':/nonce$/i.test(key)?'NONCE':category;
      const base='TEST_'+name+'_Q'+file+'_L'+n+'_';
      let variable=base+(++ordinal);
      while(reserved.has(variable)) variable=base+(++ordinal);
      reserved.add(variable);
      // Equality alone warrants review, never a shared binding.
      const prior=raw.get(value);
      if(prior) {repeated.add(prior); repeated.add(variable);}
      raw.set(value,variable);
      originals.set(variable,value);
      items.push({id:path+':parameter:'+n+':'+ordinal,source:path,sourceLine:n,scope:ctx?.scope??path,
        stepId,category,variable,binding,relationship:binding?'Shared configuration':config?'Static helper field':json?'Shared JSON reader':
          ctx?.cells?'Examples cell':ctx?.scope.endsWith(':background')?'Background binding':'Scoped literal',
        status:'PARAMETERIZED',reviewRequired:true,remediation:'REPLACED',excerpt:'[REDACTED]',generated:[],
        policy:{parse:'LOCAL',conversion:'LOCAL',groq:'BLOCKED',export:'RECHECK',runtime:'NOT_AUTHORIZED'}});
      return '#('+variable+')';
    }
    if(ctx?.cells) {
      const cells=line.split('|');
      if(cells.length!==ctx.cells.length+2||line.includes('\\')) continue;
      for(let j=0;j<ctx.cells.length;j++) {
        const key=ctx.cells[j], value=cells[j+1].trim();
        if(!/^\w+$/.test(key)) continue;
        const binding=ctx.uses?.get(key);
        if(binding?.object) {
          const field=/^(\{\s*(?:Authorization|"Authorization"|'Authorization')\s*:\s*)(['"])([^'"\\]+)\2(\s*\})$/i.exec(value);
          if(field && scanSecrets(line).some(f=>f.pattern==='INVALID_TOKEN_FIXTURE')) {
            const token=replace(field[3],'Authorization',undefined,binding.stepId);
            if(token) cells[j+1]=field[1]+JSON.stringify(token)+field[4];
          }
          continue;
        }
        if(!/^[-\w@.+]+$/.test(value)) continue;
        if(/^(?:true|false|null|-?\d+(?:\.\d+)?)$/.test(value)) continue;
        const use=binding;
        if(!use) continue;
        const token=replace(value,scanSecrets(key+' = "x"').length?key:use.key,undefined,use.stepId);
        if(token) cells[j+1]=token;
      }
      lines[i]=cells.join('|');
      continue;
    }
    if(config) {
      const m=/^(\s*\w+\.([a-zA-Z_]\w*)\s*=\s*)(['"])([^'"\\]+)\3(\s*;?\s*)$/.exec(line);
      if(m) {
        const token=replace(m[4],m[2],globalConfig?m[2]:undefined);
        if(token) lines[i]=m[1]+'process.env.'+items.at(-1)!.variable+m[5];
      }
      continue;
    }
    lines[i]=line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g,(quoted:string,offset:number)=>{
      const left=line.slice(0,offset),right=line.slice(offset+quoted.length);
      if(ctx && !ctx.json && !right.trim() && /^\s*(?:\*|Given|When|And|But)\s+def\s+\w*password\s*=\s*[a-zA-Z_]\w*\s*\+\s*$/i.test(left))
        return replace(quoted.slice(1,-1),'password')?.slice(2,-1)??quoted;
      const simple=!json&&!ctx?.json && /^\s*(?:\*|Given|When|Then|And|But)\s+(?:(?:def|param|header)\s+[\w.-]+\s*=\s*|request\s+)$/i.test(left) && !right.trim();
      const field=/["']?([\w.-]+)["']?\s*[:=]\s*$/.exec(left);
      if(!simple && (!/(?:[:[,])\s*$/.test(left)||!/^\s*(?:[,}\]]|$)/.test(right))) return quoted;
      const token=replace(quoted.slice(1,-1),field?.[1]??'');
      return token ? JSON.stringify(token) : quoted;
    });
    if(items.length>128) return;
  }
  if(globalConfig && items.some(r=>lines.filter(l=>l.trim().startsWith('config.'+r.binding)).length!==1)) return;
  const safe=lines.map((line,i)=>line+(endings[i]??'')).join('');
  if(!items.length||items.length>128) return;
  const remaining=scanSecrets(safe);
  // Raw values stay inside transform. Keep only IDs of incomplete substitutions.
  const residual=new Set(items.filter(item=>safe.includes(originals.get(item.variable)!)).map(item=>item.id));
  return {source:safe,items,remaining,residual};
}


// Both migration modes consume only the sanitized projection above.
// No original text is returned for denied, ambiguous or unchanged input.
export function analyzeParameters(path:string,source:string) {
  const denied={parse:'BLOCKED',conversion:'BLOCKED',groq:'BLOCKED',export:'BLOCKED',runtime:'NOT_AUTHORIZED'} as const;
  const local={...denied,parse:'LOCAL',conversion:'LOCAL',export:'RECHECK'} as const;
  const empty={source:undefined,items:[],configuration:[],environmentExample:'',remaining:[] as SecurityFinding[],recovery:[] as Recovery} as const;
  const unsafePath=path.length>240 || /^(?:[\\/]|[A-Za-z]:)|(?:^|[\\/])\.\.(?:[\\/]|$)|[\r\n\0]/.test(path)
    || !!excluded(path) || !!scanSecrets(path,'MAPPING').length;
  const oversized=Buffer.byteLength(source)>projectLimits.file;
  const findings=unsafePath || oversized ? [] : scanSecrets(source);
  const prohibited=unsafePath || oversized || findings.some(f=>f.category==='PRIVATE_KEY'||f.pattern==='KEY_SIGNATURE');
  const review=(status:'BLOCKED'|'MANUAL_REVIEW_REQUIRED',reason:string,unresolved=findings)=>({
    ...empty,status,policy:denied,findings,
    manualReview:(unresolved.length?unresolved:[undefined]).map(f=>({
      sourceLine:f?.line,category:f?.category,reason,excerpt:'[REDACTED]' as const,
    })),
  });
  if(prohibited) return review('BLOCKED',oversized?'INPUT_LIMIT':'PROHIBITED_ARTIFACT');
  const repeated=new Set<string>();
  const safe=transform(path,source,repeated);
  if(!safe) {
    if(findings.length) return review('MANUAL_REVIEW_REQUIRED','UNSAFE_OR_AMBIGUOUS_TRANSFORMATION');
    return {...empty,status:'NOT_APPLICABLE' as const,policy:local,findings,manualReview:[]};
  }
  const names=safe.items.map(item=>item.variable);
  const references=parameterReferences(path,safe.source,names);
  if(!references) return review('MANUAL_REVIEW_REQUIRED','UNSUPPORTED_SCOPE_OR_EXPANSION');
  if(safe.remaining.length || safe.residual.size){
    const remaining=safe.remaining.length?safe.remaining:findings;
    const pending=review('MANUAL_REVIEW_REQUIRED','UNRESOLVED_AFTER_RESCAN',remaining);
    const recovery=safe.items.map(item=>({
      id:item.id,sourceLine:item.sourceLine,category:item.category,variable:item.variable,
      pattern:findings.find(f=>f.line===item.sourceLine && f.category===item.category)?.pattern,
      status:safe.residual.has(item.id)?'PENDING' as const:'REPLACED' as const,
    }));
    return {...pending,recovery,remaining};
  }
  const configuration=safe.items.map(({variable,id,sourceLine,scope,stepId})=>({
    variable,remediationId:id,sourceLine,scope,stepId,required:true as const,type:'string' as const,
    references:references.get(variable)??[],
  }));
  for(const item of safe.items) {
    item.references=references.get(item.variable)??[];
    item.reviewReason=repeated.has(item.variable)?'CONFIRM_RELATIONSHIP':'CONFIRM_CONFIGURATION';
  }
  const manualReview=safe.items.map(item=>({
    remediationId:item.id,sourceLine:item.sourceLine,category:item.category,excerpt:item.excerpt,
    reason:item.reviewReason!,
  }));
  return {source:safe.source,items:safe.items,status:'PARAMETERIZED' as const,configuration,environmentExample:names.map(n=>n+'=').join('\n'),
    findings,manualReview,policy:local};
}

// Return only redacted recovery metadata for blocked files. A retry rebuilds
// the same scoped mappings from the local original without storing a draft.
export function admission(path:string,source:string,enabled:boolean){
  const plan=enabled?analyzeParameters(path,source):undefined;
  if(plan?.status==='PARAMETERIZED'){
    return {source:plan.source,items:plan.items,findings:scanSecrets(plan.source),recovery:[]};
  }
  const recovery=plan?.recovery??[];
  const findings=plan?.remaining.length ? plan.remaining : scanSecrets(source);
  if(!findings.length && plan?.policy.parse==='BLOCKED')
    findings.push({origin:'INPUT',category:'CONFIGURED',line:0,redacted:'[REDACTED]'});
  return {source:undefined,items:undefined,findings,recovery};
}
export type Recovery=Array<Pick<Remediation,'id'|'sourceLine'|'category'|'variable'> & {status:'REPLACED'|'PENDING';pattern?:SecurityFinding['pattern']}>;

export type ParameterAnalysis=ReturnType<typeof analyzeParameters>;
