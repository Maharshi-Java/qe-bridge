import type { Feature } from './model.js';
import { DataFlow } from './data-flow.js';
import { definition, expression, literal, pathSegments, type Scope } from './expressions.js';
import { parseKarate } from './parser.js';

import { assertion, documentAssertion, helperLines } from './assertions.js';
import { assertionMappings, execution, type AssertionMapping, type ScenarioConversion, type StepConversion } from './tracking.js';

export interface ConversionWarning {
  code: 'UNSUPPORTED_STEP' | 'UNSUPPORTED_OUTLINE' | 'UNSUPPORTED_TAG' | 'NO_SCENARIOS' | 'UNUSED_REQUEST';
  line: number;
  text: string;
}

export interface Conversion {
  code: string;
  complete: boolean;
  warnings: ConversionWarning[];
  scenarios: ScenarioConversion[];
  steps: StepConversion[];
  assertions: AssertionMapping[];
  unsupported: StepConversion[];
  partiallyConverted: StepConversion[];
  failed: StepConversion[];
}

function formEncoding(value?:string) {
  return !!value && /^"application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?"$/i.test(value);
}

function pendingRequest() {
  return {
    path: [] as string[], params: new Map<string, string>(),
    headers: new Map<string, string>(), form: new Map<string,string>(), body: '', inlineObject:false, steps: [] as StepConversion[],
  };
}

export type Supplements = ReadonlyMap<string, (response: string) => string[]>;

export interface ProjectBinding {
  kind: 'invoke' | 'constant' | 'data' | 'unsupported';
  variable?: string;
  shared?: string[];
  fields?: string[];
  argument?: string;
  mapper?: {owner:string;before:number;after:number};
}
export interface ProjectPlan {
  parameters?: Map<string,string>;
  bindings: Map<number, ProjectBinding>;
  inputs: string[];
  destinations: Map<number, string>;
}

function convertSteps(steps: StepConversion[], warnings: ConversionWarning[], supplements: Supplements, plan?: ProjectPlan): string[] {
  const scope: Scope = { variables: new Map(), types:new Map() };
  for (const [key,name] of plan?.parameters ?? []) {
    if (!/^(?:TEST|QA|E2E|CONDUIT)_[A-Z0-9_]+$/.test(name)) throw new Error('Invalid parameter');
    scope.types.set(key,'string');
    scope.variables.set(key, 'qeEnv(process.env.'+name+', "'+name+'")');
  }
  for (const key of plan?.inputs ?? []) {
    scope.types.set(key,'unknown');
    scope.variables.set(key, 'args[' + JSON.stringify(key) + ']');
  }
  const lines: string[] = [];
  let base = '';
  let urlStep: StepConversion | undefined;
  let pending = pendingRequest();
  const flow=new DataFlow();
  for(const key of scope.variables.keys()) flow.bind(key);
  // Retain only source locations. Never copy variable values into diagnostics.
  const failedBindings=new Map<string,number>();
  let failedRead:number|undefined;
  scope.onRead=name=>{
    flow.read(name);
    failedRead??=failedBindings.get(name);
  };
  let failedConfiguration: number | undefined;
  let failedSetting: number | undefined;
  let failedMethod: number | undefined;
  let failedUrl: number | undefined;
  let configStep:StepConversion|undefined;
  const configured=new Map<string,string>();
  const paramCounts=new Map<number,number>();
  const configFields=new Map<string,readonly string[]>();
  const headerObjects=new Map<string,string[]>();

  const http=steps.some(s=>s.command==='method');
  const callbacks=new Set<string>();
  const numericFunctions=new Set<string>();
  const uuidFactories=new Set<string>();
  const objects=new Map<string,unknown>();
  function special(rhs:string){
    if(/^Java\.type\(['"]java\.util\.UUID['"]\)$/.test(rhs))
      return {code:'() => crypto.randomUUID()',type:'unknown' as const,kind:'uuid'};
    const uuid=/^(\w+)\.randomUUID\(\)\.toString\(\)\.substring\(0,\s*([1-9]\d?)\)\.replace\(\/-\/g,\s*(?:''|"")\)$/.exec(rhs);
    if(uuid && uuidFactories.has(scope.variables.get(uuid[1])??''))
      return {code:expression(uuid[1],scope)+'().substring(0, '+uuid[2]+').replace(/-/g, "")',type:'string' as const};
    const fn=/^function\s*\(\s*([a-zA-Z_]\w*)\s*\)\s*\{\s*return\s+\1\s*([*+-])\s*(0|[1-9]\d{0,6})\s*;?\s*\}$/.exec(rhs);
    if(fn) return {code:'(value: number) => value '+fn[2]+' '+fn[3],type:'unknown' as const,kind:'numeric'};
    const call=/^(\w+)\(\s*(0|[1-9]\d{0,6})\s*\)$/.exec(rhs);
    if(call && numericFunctions.has(scope.variables.get(call[1])??''))
      return {code:expression(call[1],scope)+'('+call[2]+')',type:'number' as const};
    return;
  }

  function unused(method?:number) {
    for(const input of pending.steps){
      input.status='UNSUPPORTED';
      input.blockedByLine=method;
      input.contextIssue='MISSING_METHOD';
      input.reason=method ? 'Request at line '+method+' could not use this setting' : 'No subsequent HTTP method consumes this request setting';
      warnings.push({code:'UNUSED_REQUEST',line:input.line,text:input.text});
    }
  }

  function hasHeader(key:string){
    return [...configured.keys(),...pending.headers.keys()].some(k=>k.toLowerCase()===key.toLowerCase());
  }

  function headerKeys(value:unknown) {
    if(!value || typeof value!=='object' || Array.isArray(value)) return;
    const keys=Object.keys(value);
    if(keys.some(k=>!/^[a-zA-Z0-9_-]+$/.test(k) || k in Object.prototype)
      || new Set(keys.map(k=>k.toLowerCase())).size!==keys.length
      || Object.values(value).some(v=>typeof v!=='string'||/[\r\n]/.test(v))) return;
    return keys;
  }

  function emit(step: StepConversion): boolean {
    const { command, resolvedText: text, line, docString } = step;
    if (/<[\w.-]+>/.test(text)) return false;
    const arg = text.slice(command.length).trim();
    if (step.table || (docString && !(command === 'request' && !arg)
      && !(command === 'def' && arg.endsWith('=')) && command !== 'match')) return false;
    if(!http && step.background && !plan?.bindings.has(line)){
      const token=/^def\s+(\w*token)\s*=\s*['"]#\(TEST_TOKEN_\w+\)['"]$/i.exec(text);
      const header=/^header Authorization\s*=\s*['"]Bearer ['"]\s*\+\s*(\w+)$/;
      if(/^url\s+['"]https:\/\/[^'"]+['"]$/.test(text) || header.test(text) ||
        (token && steps.every(s=>s===step || (s.background && header.test(s.resolvedText)) ||
          !(s.resolvedText+' '+(s.resolvedDocString??'')).includes(token[1])))){
        step.reason='Background request setup unused in this non-HTTP scenario';
        lines.push('// '+step.reason+' L'+line);
        return true;
      }
    }
    const binding = plan?.bindings.get(line);
    if (binding) {
      if(binding.kind==='unsupported'){
        step.reason='Unsupported JavaScript configuration. Use a zero-argument fn returning a static string map or review the helper manually.';
        return false;
      }
      if (binding.kind === 'data' && command === 'request') {
        if (pending.body || pending.form.size) return false;
        pending.body = 'load' + line + '()';
        pending.steps.push(step);
        return true;
      }
      if(binding.mapper && binding.variable){
        const token=expression(binding.mapper.owner+'.authToken',scope);
        if(!token) return false;
        const name='v'+line+'_callback';
        const log='console.info("Karate log [REDACTED]");';
        lines.push('const '+name+' = async (article: unknown) => {',
          ...Array<string>(binding.mapper.before).fill(log),
          'const result = await invoke'+line+'(request, { article, authToken: '+token+' });',
          ...Array<string>(binding.mapper.after).fill(log),'return result;','};');
        callbacks.add(name);
        scope.variables.set(binding.variable,name);
        flow.bind(binding.variable);
        return true;
      }
      const argument = expression(binding.argument ?? '{}', scope);
      if (!argument || step.table || docString) return false;
      const value = binding.kind === 'data' ? 'load' + line + '()' : binding.kind === 'constant'
        ? 'shared' + line : 'await invoke' + line + '(request, ' + argument + ')';
      const name = 'v' + line + '_result';
      lines.push('const ' + name + ' = ' + value + ';');
      for(const key of binding.variable?[binding.variable]:binding.shared??[]) {
        configFields.delete(key);
        if(binding.fields) configFields.set(key,binding.fields);
        failedBindings.delete(key);
        flow.bind(key);
        scope.types.set(key,'unknown');
        headerObjects.delete(key);
      }
      if (binding.variable) scope.variables.set(binding.variable, name);
      for (const key of binding.shared ?? []) scope.variables.set(key, name + '[' + JSON.stringify(key) + ']');
      return true;
    }
    switch (command) {
      case 'eval delete': {
        const path=/^([a-zA-Z_]\w*)\.([a-zA-Z_]\w*)\["([a-zA-Z_]\w*)"\]$/.exec(arg);
        if(!path || pending.body || path.slice(1).some(k=>k in Object.prototype)) return false;
        const base=expression(path[1],scope);
        const object=base && objects.get(base);
        if(!base || !object || typeof object!=='object' || !Object.hasOwn(object,path[2])) return false;
        const nested=(object as Record<string,unknown>)[path[2]];
        if(!nested || typeof nested!=='object' || !Object.hasOwn(nested,path[3])) return false;
        lines.push('delete ('+base+'.'+path[2]+' as Record<string, unknown>)["'+path[3]+'"];');
        return true;
      }
      case 'def': {
        const assignment = /^([a-zA-Z_]\w*)\s*=\s*([\s\S]+)$/.exec(docString ? arg + " " + step.resolvedDocString : arg);
        if (!assignment || ['response', 'responseStatus', 'responseHeaders', 'null', 'true', 'false'].includes(assignment[1])) return false;
        const rhs=assignment[2];
        // Only the JSON response subset is translatable. Never evaluate response text.
        const map=/^karate\.map\((\w+),\s*(\w+)\)$/.exec(rhs);
        if(map){
          const array=expression(map[1],scope),callback=expression(map[2],scope);
          if(!array || !callback || !callbacks.has(callback)) return false;
          const name='v'+line+'_'+assignment[1];
          lines.push('if (!Array.isArray('+array+')) throw new Error("Expected array for karate.map");',
            'const '+name+': unknown[] = [];','for (const item of '+array+') '+name+'.push(await '+callback+'(item));');
          scope.variables.set(assignment[1],name);
          scope.types.set(assignment[1],'array');
          flow.bind(assignment[1],true);
          return true;
        }
        const supported=special(rhs.trim());
        const translated=supported??(scope.response && /^karate\.fromString\(\s*response\s*\)$/.test(rhs.trim())
          ? {code:'JSON.parse(await '+scope.response+'.text()) as unknown',type:'unknown' as const}
          : definition(rhs.trim(),scope));
        const value=translated?.code;
        headerObjects.delete(assignment[1]);
        if(value && rhs.startsWith('{')){
          const keys=headerKeys(literal(rhs));
          if(keys) headerObjects.set(assignment[1],keys);
        }
        if (!value) return false;
        const neutral=/^(?:credentials?|password)$/i.test(assignment[1]) && (rhs.startsWith('{') || rhs.includes('+'));
        const name = 'v'+line+'_'+(neutral?'configuredValue':assignment[1]);
        if(supported?.kind==='numeric') numericFunctions.add(name);
        if(supported?.kind==='uuid') uuidFactories.add(name);
        if(rhs.trim().startsWith('{')) objects.set(name,literal(rhs));
        lines.push(`const ${name} = ${value};`);
        scope.variables.set(assignment[1], name);
        configFields.delete(assignment[1]);
        failedBindings.delete(assignment[1]);
        flow.bind(assignment[1],['unknown','array'].includes(translated.type));
        scope.types.set(assignment[1],translated.type);
        return true;
      }
      case 'url': {
        const destination = plan?.destinations.get(line);
        const value = destination && /^QE_[A-Z0-9_]+$/.test(destination)
          ? 'qeEnv(process.env.'+destination+', "'+destination+'")' : expression(arg, scope);
        if (!value) return false;
        if (urlStep && pending.steps.includes(urlStep)) return false;
        base = value;
        urlStep = step;
        break;
      }
      case 'path': {
        const parts = pathSegments(arg, scope);
        if (!parts) return false;
        pending.path.push(...parts);
        break;
      }
      case 'print': {
        // Preserve the diagnostic event without logging source strings or runtime data.
        const parts=/^(?:(?:'[^'\\]*'|"[^"\\]*")\s*,\s*)?([a-zA-Z_]\w*(?:\.\w+|\[\d+\])*)$/.exec(arg);
        if(parts ? !expression(parts[1],scope) : !/^(?:'[^'#\\]*'|"[^"#\\]*")$/.test(arg)) return false;
        if(arg.includes('#(')) return false;
        lines.push('console.info("Karate print L'+line+' [REDACTED]");');
        return true;
      }
      case 'configure': {
        const map=/^headers\s*=\s*(\{.*\})$/.exec(arg);
        if(!map || configured.size || pending.headers.size || plan?.bindings.size) return false;
        const object=literal(map[1]);
        const keys=headerKeys(object);
        if(!keys?.length || keys.some(key=>!/^accept(?:-language)?$/i.test(key))) return false;
        for(const key of keys){
          const value=(object as Record<string,string>)[key];
          if(!value || /#\(|<[\w.-]+>/.test(value)) return false;
          configured.set(key,JSON.stringify(value));
        }
        configStep=step;
        return true;
      }
      case 'params': {
        const obj=literal(arg);
        if(!obj || typeof obj!=='object' || Array.isArray(obj)) return false;
        const entries=Object.entries(obj);
        if(!entries.length) return false;
        for(const [key,item] of entries){
          if(!/^[\w.-]+$/.test(key) || pending.params.has(key) || !['string','number','boolean'].includes(typeof item)) return false;
          const ref=typeof item==='string' && /^#\((\w+)\)$/.exec(item);
          if(typeof item==='string' && item.includes('#(') && (!ref || !['number','boolean','string'].includes(scope.types.get(ref[1])??''))) return false;
          const value=expression(JSON.stringify(item),scope);
          if(!value) return false;
          pending.params.set(key,value);
        }
        paramCounts.set(line,entries.length);
        break;
      }
      case 'form field': {
        const field=/^([\w.-]+)\s*=\s*(.+)$/.exec(arg);
        if(!field || pending.body || pending.form.has(field[1])) return false;
        const mime=[...pending.headers].find(([key])=>key.toLowerCase()==='content-type')?.[1];
        if(mime && !formEncoding(mime)) return false;
        const property=/^([a-zA-Z_]\w*)\.([a-zA-Z_]\w*)$/.exec(field[2]);
        if(property && configFields.get(property[1])?.includes(property[2])){
          const owner=scope.variables.get(property[1]);
          if(!owner) return false;
          flow.read(property[1]);
          pending.form.set(field[1],owner+'['+JSON.stringify(property[2])+']');
          break;
        }
        const value=definition(field[2],scope);
        if(value?.type!=='string' || !scope.variables.has(field[2]) && !/^('[^'\\]*'|"[^"\\]*")$/.test(field[2])) return false;
        pending.form.set(field[1],value.code);
        break;
      }
      case 'set': {
        // Only mutate a fresh inline request. Named objects can have live aliases.
        const field=/^request\.([a-zA-Z_]\w*)\s*=\s*(.+)$/.exec(arg);
        if(!pending.inlineObject || !field || field[1] in Object.prototype) return false;
        const value=expression(field[2],scope);
        if(!value) return false;
        pending.inlineObject=false;
        pending.body='{ ...'+pending.body+', ['+JSON.stringify(field[1])+']: '+value+' }';
        break;
      }
      case 'param':
      case 'header': {
        const assignment = /^([\w.-]+)\s*=\s*(.+)$/.exec(arg);
        if (!assignment) return false;
        if(command==='header' && pending.form.size && /^content-type$/i.test(assignment[1])
          && !formEncoding(expression(assignment[2],scope))) return false;
        const bearer = command === 'header' && (plan || /^authorization$/i.test(assignment[1]))
          ? /^(?:'Bearer '|"Bearer ")\s*\+\s*([a-zA-Z_]\w*(?:\.\w+)*)$/.exec(assignment[2]) : undefined;
        const field = bearer && !['true','false','null'].includes(bearer[1]) && expression(bearer[1], scope);
        const member=/^([a-zA-Z_]\w*)\.([a-zA-Z_]\w*)$/.exec(assignment[2]);
        if(member && configFields.has(member[1]) && !configFields.get(member[1])!.includes(member[2])) return false;
        const value = field ? '"Bearer " + String(requiredValue(' + field + '))' : expression(assignment[2], scope);
        if (!value) return false;
        const target = command === 'param' ? pending.params : pending.headers;
        if (target.has(assignment[1]) || command==='header' && hasHeader(assignment[1])) return false;
        target.set(assignment[1], value);
        break;
      }
      case 'headers': {
        const keys=headerObjects.get(arg);
        flow.read(arg);
        const source=scope.variables.get(arg);
        if(keys && source) {
          for(const key of keys){
            if(hasHeader(key) || pending.form.size && /^content-type$/i.test(key)) return false;
            pending.headers.set(key,source+'['+JSON.stringify(key)+']');
          }
        } else {
          if(!arg.startsWith('{')) return false;
          const object=literal(arg);
          const fields=headerKeys(object);
          if(!fields) return false;
          for(const key of fields){
            const value=expression(JSON.stringify((object as Record<string,string>)[key]),scope);
            if(!value || hasHeader(key) || pending.form.size && /^content-type$/i.test(key)) return false;
            pending.headers.set(key,value);
          }
        }
        break;
      }
      case 'request': {
        const value = expression(step.resolvedDocString ?? arg, scope);
        if (!value) return false;
        if (pending.body || pending.form.size) return false;
        pending.inlineObject=value.startsWith('{');
        pending.body = value;
        break;
      }
      case 'method': {
        if (!/^(get|post|put|patch|delete)$/i.test(arg)) {
          step.reason='Unsupported HTTP method';
          return false;
        }
        if(failedConfiguration){
          step.blockedByLine=failedConfiguration;
          step.reason='Request blocked by unsupported configuration at line '+failedConfiguration;
          return false;
        }
        if(failedSetting || failedUrl){
          step.blockedByLine=failedUrl??failedSetting;
          step.reason='Request blocked by '+(failedUrl?'URL':'request setting')+' at line '+(failedUrl??failedSetting);
          return false;
        }
        if (!base) {
          step.status = 'FAILED';
          step.reason = 'HTTP method requires a resolved URL';
          return false;
        }
        const start = lines.length;
        const url = `url${line}`;
        lines.push(`const ${url} = new URL(String(${base}));`);
        if (pending.path.length) {
          lines.push(`${url}.pathname = ${url}.pathname.replace(/\\/$/, "") + "/" + [${pending.path.join(', ')}].join("/");`);
        }
        for (const [key, value] of pending.params) {
          lines.push(`${url}.searchParams.set(${JSON.stringify(key)}, String(${value}));`);
        }
        const options: string[] = [];
        if(pending.form.size){
          const fields=Array.from(pending.form,([key,value])=>'['+JSON.stringify(key)+']: '+value);
          options.push('form: { '+fields.join(', ')+' }');
        }
        if (configured.size || pending.headers.size) {
          const entries = Array.from(new Map([...configured,...pending.headers]), ([key, value]) =>
            value.startsWith('qeEnv(') ? `[${JSON.stringify(key)}]: ${value}` : `[${JSON.stringify(key)}]: String(${value})`);
          options.push(`headers: { ${entries.join(', ')} }`);
        }
        if (pending.body) {
          const data = pending.body === 'null' ? 'JSON.stringify(null)' : pending.body;
          options.push(`data: ${data}`);
        }
        const config = options.length ? `, { ${options.join(', ')} }` : '';
        scope.response = `response${line}`;
        lines.push(`const ${scope.response} = await request.${arg.toLowerCase()}(${url}.href${config});`);
        urlStep?.generatedLines.push(start + 1);
        configStep?.generatedLines.push(lines.length);
        let param = start + 2 + Number(pending.path.length > 0);
        for (const input of pending.steps) {
          if (input.command === 'path') input.generatedLines.push(start + 2);
          if (input.command === 'param' || input.command==='params'){
            const count=paramCounts.get(input.line)??1;
            for(let i=0;i<count;i++) input.generatedLines.push(param++);
          }
          if(['set','form field'].includes(input.command)) input.generatedLines.push(lines.length);
          if (input.command === 'header' || input.command === 'headers' || input.command === 'request') input.generatedLines.push(lines.length);
        }
        pending = pendingRequest();
        return true;
      }
      case 'status':
        if (!/^[1-5]\d\d$/.test(arg)) return false;
        if (!scope.response) {
          step.status = 'FAILED';
          step.reason = 'Status assertion requires a preceding HTTP response';
          return false;
        }
        lines.push(`expect(${scope.response}.status()).toBe(${arg});`);
        return true;
      case 'match':
      case 'assert': {
        const header = command === 'match' && arg.startsWith('header ');
        const checks = docString
          ? documentAssertion(arg, step.resolvedDocString ?? docString.content, scope)
          : assertion(header ? arg.slice(7) : arg, scope, command === 'match', header);
        lines.push(...checks.lines);
        const supplement = supplements.get(step.executionId + ':' + step.stepId);
        if (supplement && checks.unresolved && scope.response && command === 'match') {
          lines.push(...supplement(scope.response));
          return true;
        }
        step.reason = checks.unresolved;
        return !checks.unresolved;
      }
      default: return false;
    }
    pending.steps.push(step);
    return true;
  }

  for (const step of steps) {
    const start = lines.length;
    let ok = false;
    try {
      failedRead=undefined;
      flow.beginStep();
      ok = emit(step);
      if(ok && pending.steps.at(-1)===step) flow.stage();
    } catch {
      step.status = 'FAILED';
      step.reason = 'Conversion failed while processing this step';
    }
    for (let i = start; i < lines.length; i++) step.generatedLines.push(i + 1);
    if(step.command==='method'){
      flow.finishRequest();
      flow.forget('response');
      if(ok) flow.bind('response');
      if(ok) failedBindings.delete('response');
      else failedBindings.set('response',step.line);
      failedMethod=ok?undefined:step.line;
      if(!ok){
        scope.response=undefined;
        unused(step.line);
        pending=pendingRequest();
        step.status='FAILED';
      }
      failedSetting=undefined;
    }
    if(step.command==='url'){
      failedUrl=ok?undefined:step.line;
      if(!ok){
        base='';
        urlStep=undefined;
        step.reason='URL could not be resolved. Supply its configuration or a supported destination.';
      }
    }
    if (!ok) {
      step.blockedByLine??=failedRead;
      const text=step.resolvedText;
      if(step.command==='configure' || /^cookies?\b/.test(text)) failedConfiguration??=step.line;
      const write=/^(?:set|remove|eval delete)\s+([a-zA-Z_]\w*)/.exec(text)
        ?? /^(?:eval\s+)?([a-zA-Z_]\w*)(?:\.\w+|\[[^\]]+\])*(?:\s*(?:[+*/%-]?=(?!=)|\+\+|--)|\.(?:push|pop|shift|unshift|splice|sort|reverse|put|add)\s*\()/.exec(text);
      if(write || step.command==='set' || /^remove\b/.test(text)){
        const target=write?.[1];
        if(!target || target==='request') failedSetting??=step.line;
        if(target){
          const mutation=flow.mutation(target);
          if(mutation.staged) failedSetting??=step.line;
          for(const name of mutation.names){
            failedBindings.set(name,step.line);
            flow.forget(name);
            if(name==='response') scope.response=undefined;
            scope.variables.delete(name);
            scope.types.set(name,'unknown');
            headerObjects.delete(name);
          }
        }
        step.reason='Unsupported mutation. Affected references require review before reuse.';
      }
      if(['path','header','headers','param','params','request','form field'].includes(step.command)
        || /^(?:multipart|form fields|retry until|soap action)\b/.test(text)){
        failedSetting??=step.line;
        step.reason='Unresolved '+step.command+' value. Check its declaration and dependencies.';
      }
      if(step.command==='def'){
        const variable=/^def\s+(\w+)/.exec(step.resolvedText)?.[1];
        if(variable){failedBindings.set(variable,step.line);flow.forget(variable);scope.variables.delete(variable);scope.types.set(variable,'unknown');headerObjects.delete(variable);}
        if(!step.reason && /\b(?:call(?:once)?\s+read|read|karate\.call)\s*\(/.test(step.text))
          step.reason='Supply and analyze the referenced file before conversion.';
      }
      if(failedMethod && ['match','status','assert'].includes(step.command) &&
        (step.command==='status'||/\bresponse(?:Status|Headers)?\b/.test(step.resolvedText))){
        step.status='FAILED';
        step.blockedByLine=failedMethod;
        step.reason='No response from the failed request at line '+failedMethod;
      }
      if (step.status !== 'FAILED') {
        step.status = step.generatedLines.length ? 'PARTIALLY_CONVERTED' : 'UNSUPPORTED';
      }
      step.reason ??= 'Unsupported syntax, unresolved reference or missing request context';
      warnings.push({ code: 'UNSUPPORTED_STEP', line: step.line, text: step.text });
      lines.push(`// Unsupported step at line ${step.line}`);
    }
  }
  if(configStep && !configStep.generatedLines.length) pending.steps.push(configStep);
  unused();
  // Materialize a body only when emitted code consumes it. Keep the first
  // body read after any earlier status checks, and remap original statements.
  const seen=new Set<string>();
  const positions=[0];
  const rendered:string[]=[];
  for(const statement of lines){
    const code=statement.replace(/\0response(\d+)\0/g,(_,id:string)=>{
      if(!seen.has(id)){
        rendered.push('const body'+id+': unknown = await response'+id+'.json();');
        seen.add(id);
      }
      return 'body'+id;
    });
    positions.push(rendered.push(code));
  }
  for(const step of steps) step.generatedLines=step.generatedLines.map(n=>positions[n]);
  // Keep calls without a response consumer as standalone await statements.
  return rendered.map((line, index) => {
    const binding = /^const (response\d+) = await request\./.exec(line);
    if (!binding || rendered.slice(index + 1).some(next => next.includes(binding[1] + '.'))) return line;
    return line.slice(line.indexOf('await'));
  });
}

export function renderProjectFeature(feature: Feature, filename: string, plan: ProjectPlan) {
  return renderFeature(feature, filename, new Map(), plan);
}

export function convertFeature(feature: Feature, filename = '<memory>'): Conversion {
  return renderFeature(feature, filename, new Map());
}

// Internal only. Supplements are validated, local renderers for unresolved checks.
export function renderFeature(feature: Feature, filename: string, supplements: Supplements, plan?: ProjectPlan): Conversion {
  const warnings: ConversionWarning[] = [];
  const scenarios: ScenarioConversion[] = [];
  const steps: StepConversion[] = [];
  const lines = [`test.describe(${JSON.stringify(feature.name)}, () => {`];
  const titles = new Set<string>();
  if (!feature.scenarios.length) {
    warnings.push({ code: 'NO_SCENARIOS', line: feature.line, text: feature.name });
    const orphan = execution(feature, { ...feature, steps: [], kind: 'scenario', examples: [] }, filename);
    for (const step of orphan.steps) {
      step.status = 'UNSUPPORTED';
      step.contextIssue = 'NO_SCENARIO';
      step.reason = 'Background has no scenario';
      steps.push(step);
    }
  }
  for (const scenario of feature.scenarios) {
    for (const examples of scenario.examples.length ? scenario.examples : [undefined]) {
      for (const row of examples?.rows.length ? examples.rows : [undefined]) {
        const run = execution(feature, scenario, filename, examples, row);
        const { detail } = run;
        if (detail.reason) {
          detail.contextIssue = 'EXAMPLES';
          warnings.push({ code: 'UNSUPPORTED_OUTLINE', line: examples?.line ?? scenario.line, text: scenario.name });
        }
        for (const tag of [...feature.tags, ...scenario.tags, ...(examples?.tags ?? [])]) {
          if (/^@(setup|env|envnot|parallel|report)(=|$)/.test(tag.name)) {
            detail.contextIssue = 'EXECUTION_TAG';
            warnings.push({ code: 'UNSUPPORTED_TAG', line: tag.line, text: tag.name });
            detail.reason ??= 'Unsupported Karate execution tag ' + tag.name;
          }
        }
        const body = convertSteps(run.steps, warnings, supplements, plan);
        if (detail.reason) {
          for (const step of run.steps) {
            if (step.status === 'CONVERTED') {
              step.status = 'PARTIALLY_CONVERTED';
              step.reason = detail.reason;
            }
          }
        }
        const unresolved = run.steps.filter(step => step.status !== 'CONVERTED');
        if (detail.reason || unresolved.length) {
          detail.status = unresolved.some(s => s.status === 'FAILED') ? 'FAILED'
            : run.steps.some(s => s.generatedLines.length) ? 'PARTIALLY_CONVERTED' : 'UNSUPPORTED';
          detail.reason ??= unresolved[0].reason;
        }
        const assisted = run.steps.some(s => supplements.has(s.executionId + ':' + s.stepId));
        const runner = assisted || detail.status !== 'CONVERTED' || detail.tags.includes('@ignore') ? 'test.skip' : 'test';
        while (titles.has(detail.title)) detail.title += ` (line ${row?.line ?? scenario.line})`;
        titles.add(detail.title);
        const tags = detail.tags.length ? `{ tag: ${JSON.stringify(detail.tags)} }, ` : '';
        lines.push(`  ${runner}(${JSON.stringify(detail.title)}, ${tags}async ({ request }) => {`);
        for (const step of run.steps) step.generatedLines = step.generatedLines.map(n => n + lines.length);
        lines.push(...body.map(line => `    ${line}`), '  });');
        scenarios.push(detail);
        steps.push(...run.steps);
      }
    }
  }
  lines.push('});', '');
  const prefix = ['import { test, expect } from "@playwright/test";', '', ...helperLines(lines), ...(plan?.parameters?.size || plan?.destinations.size ? ['function qeEnv(value: string | undefined, name: string): string { if (!value) throw new Error("Missing required configuration " + name); return value; }'] : [])];
  if (supplements.size) prefix.unshift('// AI-ASSISTED: affected tests remain skipped pending human review.');
  if (warnings.length) prefix.unshift('// INCOMPLETE: review conversion warnings. Affected tests are skipped.');
  for (const step of steps) step.generatedLines = step.generatedLines.map(n => n + prefix.length);
  const unique = new Map(warnings.map(item => [`${item.line}:${item.code}`, item]));
  const result = {
    code: [...prefix, ...lines].join('\n'), complete: !warnings.length,
    warnings: [...unique.values()].sort((a, b) => a.line - b.line),
    scenarios, steps, assertions: assertionMappings(steps),
    unsupported: steps.filter(s => s.status === 'UNSUPPORTED'),
    partiallyConverted: steps.filter(s => s.status === 'PARTIALLY_CONVERTED'),
    failed: steps.filter(s => s.status === 'FAILED'),
  };
  validationInput.set(steps, { code: result.code });
  return result;
}

// Keep source text out of serialized conversion results. Callers restoring
// persisted mappings can supply the source and baseline to validation.
export const validationInput = new WeakMap<StepConversion[], { source?: string; code: string }>();

export function convertKarate(source: string, filename?: string) {
  const parsed = parseKarate(source);
  if (!parsed.ok) return parsed;
  const result = { ok: true as const, ...convertFeature(parsed.feature, filename) };
  validationInput.set(result.steps, { source, code: result.code });
  return result;
}
