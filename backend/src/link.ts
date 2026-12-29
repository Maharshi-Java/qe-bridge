import { createHash } from 'node:crypto';
import { projectLiteral, renderProjectFeature, validateConversion, type Conversion, type ProjectPlan } from '@qe-bridge/conversion-core';
import type { Dependency } from './dependencies.js';
import type { ProjectFile } from './project.js';
import type { Layout, Output } from './profiles.js';

type Parameters = Record<string, string>;
export interface Helper {
  path: string; inputs: Parameters; fields: Map<string,string>; pure: boolean; scenarioId: string;
}
// Recognize one bounded, sequential callback shape. No source JavaScript is run or copied.
function callback(step:ReturnType<typeof stepsOf>[number],file:ProjectFile) {
  const text=step.docString?.content.trim();
  const name=/^def ([a-zA-Z_]\w*)\s*=$/.exec(step.text)?.[1];
  if(!name || !text || text.length>8192) return;
  const statements=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const logs:number[]=[];
  const code=statements.filter((s,i)=>{
    if(!/^karate\.log\(\s*'[^'\\]*'(?:\s*,\s*(?:index\s*\+\s*1|article\.title|result\.articleSlug))?\s*\);$/.test(s)) return true;
    logs.push(i);
    return false;
  }).join(' ');
  const match=/^function\s*\(\s*article\s*,\s*index\s*\)\s*\{\s*var result\s*=\s*karate\.call\(\s*['"][\w:/.-]+['"]\s*,\s*\{\s*article\s*:\s*article\s*,\s*authToken\s*:\s*([a-zA-Z_]\w*)\.authToken\s*\}\s*\);\s*return result;\s*\}$/.exec(code);
  if(!match || ['index','article','result',name].includes(match[1])) return;
  const owner=file.feature?.scenarios.find(s=>s.steps.includes(step));
  const next=owner?.steps[owner.steps.indexOf(step)+1];
  const map=next && /^def \w+\s*=\s*karate\.map\((\w+),\s*(\w+)\)$/.exec(next.text);
  if(!owner || !next || !map || map[2]!==name) return;
  const prior=owner.steps.slice(0,owner.steps.indexOf(step));
  const data=prior.filter(s=>/^def (\w+)\s*=\s*read\(/.exec(s.text)?.[1]===map[1]).at(-1);
  const login=prior.filter(s=>/^def (\w+)\s*=\s*call read\(/.exec(s.text)?.[1]===match[1]).at(-1);
  if(!login || !data || prior.some(s=>s.line>data.line && !/^(?:match|assert|print) /.test(s.text)
      && (s.text+' '+(s.docString?.content??'')).includes(map[1]))) return;
  const call=statements.findIndex(s=>s.startsWith('var result'));
  if(logs.some(i=>i===0 || i===statements.length-1 || (i<call && statements[i].includes('result.')))) return;
  return {dataStepId:data.stepId,mapStepId:next.stepId,variable:name,argument:'{}',inputs:{article:'unknown',authToken:'unknown'},owner:match[1],
    before:logs.filter(i=>i<call).length,after:logs.filter(i=>i>call).length};
}

export function invocation(step: string, file?:ProjectFile, line?:number) {
  const m = /^(?:def\s+([a-zA-Z_]\w*)\s*=\s*)?(?:(?:call|callonce)\s+read\(\s*['"][^'"]+['"]\s*\)(?:\s+(\{.*\}|[a-zA-Z_]\w*))?|karate\.call\(\s*['"][^'"]+['"]\s*(?:,\s*(\{.*\}))?\s*\))$/.exec(step);
  if (!m || (m[1] && /^(?:response|responseStatus|responseHeaders|__proto__|constructor|true|false|null)$/.test(m[1]))) return;
  const argument = m[2] ?? m[3] ?? '{}';
  try {
    let source=argument;
    if(file && line && /^\w+$/.test(argument)){
      const prior=[...(file.feature?.background?.steps??[]),...(file.feature?.scenarios.find(s=>s.steps.some(t=>t.line===line))?.steps??[])].filter(s=>s.line<line);
      const declaration=prior.filter(s=>/^def\s+(\w+)\s*=/.exec(s.text)?.[1]===argument).at(-1);
      if(!declaration || prior.some(s=>s.line>declaration.line && s.text.includes(argument))) return;
      source=declaration.docString?.content??declaration.text.slice(declaration.text.indexOf('=')+1).trim();
    }
    const value = projectLiteral(source);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const inputs: Parameters = {};
    for (const [key, v] of Object.entries(value).sort()) {
      if (!/^[a-zA-Z_]\w*$/.test(key) || key in Object.prototype || /^(response|responseStatus|responseHeaders|__arg)$/.test(key)
        || !['string','number','boolean'].includes(typeof v) || (/#\(|<[\w.-]+>/.test(String(v)) && !file?.remediations?.some(r=>v==='#('+r.variable+')'))) return;
      inputs[key] = typeof v;
    }
    return { variable: m[1], argument, inputs };
  } catch { return; }
}

export function stepsOf(f: ProjectFile) {
  return [...(f.feature?.background?.steps ?? []), ...(f.feature?.scenarios.flatMap(s => s.steps) ?? [])];
}

export function contract(f: ProjectFile, incoming: Dependency[], files: Map<string, ProjectFile>, layout: Layout) {
  const scenario = f.feature?.scenarios[0];
  if (!scenario || f.feature!.scenarios.length !== 1 || scenario.kind !== 'scenario') return;
  const steps = stepsOf(f);
  const fields = new Map<string,string>();
  let pure = !!steps.length;
  for (const s of steps) {
    const m = /^def\s+([a-zA-Z_]\w*)\s*=\s*(.+)$/.exec(s.docString ? s.text+' '+s.docString.content.trim().replace(/\s+/g,' ') : s.text);
    if (!m || !/^(?:-?\d+(?:\.\d+)?|true|false|null|'[^'\\]*'|"[^"\\]*")$/.test(m[2])) pure = false;
    if (m) {
      if (m[1] in Object.prototype) return;
      // Only ordinary declarations can be rebound. Linked calls have separate return bindings.
      if(fields.has(m[1])){
        if(steps.some(step=>step.text.match(/^def\s+(\w+)\s*=/)?.[1]===m[1]
          && /\b(?:read|call|callonce)\b/.test(step.text))) return;
        pure=false;
      }
      if(s.docString) pure=false;
      fields.set(m[1], 'v' + s.line + '_' + (/^(?:credentials?|password)$/i.test(m[1]) && (m[2].startsWith('{') || m[2].includes('+'))?'configuredValue':m[1]));
    } else if (s.command === 'def') return;
  }
  const signatures = incoming.flatMap(e => {
    const step = stepsOf(files.get(e.sourceId)!).find(s => s.stepId === e.stepId);
    const call = step && (callback(step,files.get(e.sourceId)!)??invocation(step.text,files.get(e.sourceId),step.line));
    return call ? [call.inputs] : [];
  });
  if (!signatures.length || signatures.some(sig => JSON.stringify(sig) !== JSON.stringify(signatures[0]))) return;
  const inputs = signatures[0];
  if (Object.keys(inputs).some(key => fields.has(key))) return;
  const auth = incoming.some(e => e.authentication);
  const path = (auth ? layout.settings.fixtureDir : layout.settings.helperDir) + '/' + layout.name(f.path) + '.ts';
  return { path, inputs, fields, pure: pure && !Object.keys(inputs).length, scenarioId: scenario.scenarioId };
}

export interface Mapping {
  iteration?:{dataStepId:string;mapStepId:string};
  id: string; source: string; target?: string; generated?: string; line: number; stepId?: string;
  operation: Dependency['operation']; type: Dependency['type']; resolution: Dependency['status'];
  status: 'MAPPED' | 'UNRESOLVED'; reason?: string;
}
export function link(file: ProjectFile, path: string, edges: Dependency[], layout: Layout,
  helpers: Map<string,Helper>, data: Map<string,string>, mapping: Map<string,Mapping>, helper?: Helper,
  readers?:ReadonlyMap<string,{path:string;fields:string[];destinations:Map<string,string>}>) {
  const imports: string[] = [], dependencies = new Set<string>();
  const plan: ProjectPlan = { inputs: Object.keys(helper?.inputs ?? {}), bindings: new Map(), destinations: new Map() };
  const steps = stepsOf(file);
  const environment: string[] = [];
  for (const s of steps.filter(s => s.command === 'url')) {
    const arg = s.text.slice(3).trim();
    if (/^(['"])https?:\/\/[\w.-]+\.invalid(?:\/[^'"\\]*)?\1$/i.test(arg) && !/[<#]/.test(arg)) continue;
    const key = /^(?:baseUrl|config\.baseUrl|(?:karate\.properties|process\.env)(?:\.BASE_URL|\[['"]BASE_URL['"]\]))$/i.test(arg) ? 'QE_BASE_URL' : 'QE_URL_' + createHash('sha256').update(file.path).digest('hex').slice(0,12).toUpperCase() + '_' + s.line;
    environment.push(key);
    plan.destinations.set(s.line, key);
  }
  for (const e of edges) {
    const m = mapping.get(e.id)!;
    const step = steps.find(s => s.stepId === e.stepId);
    if (!step || !e.targetId || e.status !== 'RESOLVED' || edges.filter(x => x.stepId === e.stepId).length !== 1) return;
    const line = step.line;
    const mapper=callback(step,file);
    if (step.table || (step.docString && !mapper) || /<[\w.-]+>/.test(step.text)) return;
    const read = /^(?:def\s+([a-zA-Z_]\w*)\s*=\s*|request\s+)read\(\s*(?:['"][^'"]+['"]|\w+)\s*\)$/.exec(step.text);
    const resource = data.get(e.targetId);
    if (resource && read && e.operation === 'READ' && !/^(?:response|responseStatus|responseHeaders|__proto__)$/.test(read[1])) {
      imports.push('import { load as load' + line + ' } from ' + layout.specifier(path, resource) + ';');
      dependencies.add(resource);
      plan.bindings.set(line, { kind: 'data', variable: read[1] });
      m.generated = resource;
      continue;
    }
    const target = (e.targetScenarioId && helpers.get(e.targetScenarioId)) || helpers.get(e.targetId);
    const call = mapper??invocation(step.text,file,step.line);
    const reader=readers?.get(e.targetId);
    if(call?.variable && e.operation==='CALL' && /\.js$/i.test(e.targetId)){
      const owner=file.feature?.scenarios.find(s=>s.steps.includes(step));
      const scoped=owner ? owner.steps : steps;
      if(!reader || call.argument!=='{}' || step.text.trim().endsWith('}')){
        m.reason='JavaScript call needs a zero-argument fn returning static string fields. Dynamic code was not executed.';
        plan.bindings.set(line,{kind:'unsupported',variable:call.variable});
        for(const s of scoped) if(s.command==='url' && s.line>line && s.text.slice(3).trim().startsWith(call.variable+'.'))
          plan.destinations.delete(s.line);
        continue;
      }
      imports.push('import { load as load'+line+' } from '+layout.specifier(path,reader.path)+';');
      dependencies.add(reader.path);
      plan.bindings.set(line,{kind:'data',variable:call.variable,fields:reader.fields});
      m.generated=reader.path;
      for(const s of scoped){
        if(s.line<=line) continue;
        if(/^def\s+(\w+)\s*=/.exec(s.text)?.[1]===call.variable) return;
        if(s.command!=='url') continue;
        const arg=s.text.slice(3).trim();
        if(!arg.startsWith(call.variable+'.')) continue;
        const dest=reader.destinations.get(arg.slice(call.variable.length+1));
        if(!dest) return;
        plan.destinations.set(s.line,dest);
      }
      continue;
    }
    if (!target || !call || (e.targetScenarioId && e.targetScenarioId !== target.scenarioId)
      || JSON.stringify(call.inputs) !== JSON.stringify(target.inputs)) return;
    const once = e.operation === 'CALL_ONCE';
    const background = file.feature?.background?.steps.some(s => s.line === line);
    if (once && (!background || !target.pure)) { m.reason = 'Unsupported callonce lifecycle'; return; }
    const terminal = file.feature?.scenarios.some(s => s.steps.at(-1)?.stepId === step.stepId);
    // An unassigned call can change caller state. Only immutable definitions or
    // a terminal invocation with no subsequent consumer can be represented.
    if (!call.variable && (helper || (!target.pure && !terminal) || e.operation === 'KARATE_CALL' && !terminal)) return;
    if(mapper && (!target.fields.has('articleSlug') || once || background || helper)) return;
    if(mapper) m.iteration={dataStepId:mapper.dataStepId,mapStepId:mapper.mapStepId};
    if (call.variable && !mapper) {
      // Only explicitly returned def fields are available. Never guess response or session state.
      const reads = new RegExp('\\b' + call.variable + '\\b(?:\\.([a-zA-Z_]\\w*))?', 'g');
      // A scenario declaration cannot be read by a sibling scenario.
      const scenarios=file.feature!.scenarios;
      const owner=scenarios.find(s=>s.steps.includes(step));
      const scopes=owner?[owner.steps]:scenarios.map(s=>[...(file.feature!.background?.steps??[]),...s.steps]);
      for (const scope of scopes) for (const s of scope.filter(s => s.line > line)) {
        if(/^def\s+(\w+)\s*=/.exec(s.text)?.[1]===call.variable){
          if(reads.test(s.text.slice(s.text.indexOf('=')+1))) return;
          break;
        }
        if(s.text==='print '+call.variable) continue;
        for (const ref of (s.text + '\n' + (s.docString?.content ?? '')).matchAll(reads)) if (!ref[1] || !target.fields.has(ref[1])) return;
      }
    }
    dependencies.add(target.path);
    imports.push('import { invoke as invoke' + line + ' } from ' + layout.specifier(path, target.path) + ';');
    if (once) imports.push('const shared' + line + ' = invoke' + line + '();');
    plan.bindings.set(line, { kind: once ? 'constant' : 'invoke', variable: call.variable,
      mapper, argument: call.argument, shared: call.variable ? undefined : [...target.fields.keys()] });
    m.generated = target.path;
  }
  return { plan, imports, dependencies, environment };
}

export type Links = NonNullable<ReturnType<typeof link>>;
export function linkedConversion(file: ProjectFile, links: Links) {
  const conversion = renderProjectFeature(file.feature!, file.path, links.plan);
  const validation = validateConversion(conversion, { source: file.source, typeCheck: false });
  return { conversion, validation };
}

// Keep the original line count so all step and assertion locations still match.
export function adapt(conversion: Pick<Conversion, 'code'>, path: string, links: Links, layout: Layout,
  framework: Output[], gate: boolean, helper?: Helper) {
  const lines = conversion.code.split('\n');
  const first = lines.findIndex(l => l.startsWith('import { test, expect }'));
  const describe = lines.findIndex(l => l.startsWith('test.describe('));
  if (first < 0 || describe < 0) throw new Error('Unexpected converter structure');
  if (helper) {
    const params = Object.entries(helper.inputs).map(([key,type]) => /password|credentials?|token/i.test(key) ? '['+JSON.stringify(key)+']: '+type : key + ': ' + type).join('; ');
    const names = [...helper.fields].map(([key,value]) => {
      const binding = [...links.plan.bindings].find(([, b]) => b.variable === key);
      return key + ': ' + (binding ? 'v' + binding[0] + '_result' : value);
    });
    lines[first] = 'import { expect, type APIRequestContext } from "@playwright/test";';
    lines[describe] = helper.pure ? 'export function invoke(_request?: APIRequestContext, _args?: Record<string, never>) {'
      : 'export async function invoke(request: APIRequestContext, args: { ' + params + ' }) {';
    lines[describe + 1] = '';
    lines[lines.length - 3] = '  return Object.freeze({ ' + names.join(', ') + ' });';
    lines[lines.length - 2] = '}';
  }
  const fixture = framework.find(f => f.kind === 'FIXTURE');
  if (fixture && !helper) {
    lines[first] = 'import { test, expect } from ' + layout.specifier(path, fixture.path) + ';';
    links.dependencies.add(fixture.path);
  }
  const client = framework.find(f => f.kind === 'CLIENT');
  if (client) {
    links.dependencies.add(client.path);
    links.imports.push('import { client } from ' + layout.specifier(path, client.path) + ';');
  }
  lines[first + 1] = links.imports.join(' ');
  for (let i = describe + 1; i < lines.length; i++) {
    if (/^ {2}test(?:\.skip)?\(/.test(lines[i])) {
      if (fixture) lines[i] = lines[i].replace(/async \(\{ request \}\) => \{$/, 'async ({ api: request }) => {');
      if (gate) lines[i] = lines[i].replace(/^ {2}test\(/, '  test.skip(');
    }
    if (client) lines[i] = lines[i].replace(/^( {4}(?:const response\d+ = )?await )request\./, '$1client(request).');
  }
  return lines.join('\n');
}
