import JSON5 from 'json5';
import { scalar, type Value, type ValueType } from './scalar.js';

export interface Scope {
  variables: Map<string, string>;
  types: Map<string,ValueType>;
  response?: string;
  onRead?: (name:string)=>void;
}

// Internal markers cannot collide with source literals, which are JSON encoded.
export function bodyRef(response:string){ return '\0'+response+'\0'; }

function reference(text: string, scope: Scope): string | undefined {
  const response = scope.response;
  if (response) {
    if (text === 'responseStatus') return `${response}.status()`;
    const header = /^responseHeaders(?:\[['"]([\w.-]+)['"]\]|\.([\w-]+))(?:\[(0|[1-9]\d*)\])?$/.exec(text);
    if (header) {
      const key = JSON.stringify((header[1] ?? header[2]).toLowerCase());
      return `headerValues(${response}.headersArray(), ${key})${header[3] ? `?.[${header[3]}]` : ''}`;
    }
  }
  const path = /^([a-zA-Z_]\w*)((?:\.[\w$]+|\[(?:0|[1-9]\d*|'[\w.-]+'|"[\w.-]+")\])*)$/.exec(text);
  if (!path) return;
  scope.onRead?.(path[1]);
  const body = path[1] === 'response' && response;
  const base = body ? bodyRef(body) : scope.variables.get(path[1]);
  if (!base || !path[2]) return base;
  if(path[2]==='.length' && scope.types.get(path[1])==='string') return base+'.length';
  const keys = Array.from(path[2].matchAll(/\.([\w$]+)|\[['"]?([\w.-]+)['"]?\]/g), m => m[1] ?? m[2]);
  return `readField(${base}, ${JSON.stringify(keys)})`;
}

export function literal(text: string): unknown {
  // JSON5 accepts unquoted keys. Turn bare variable values into the same
  // restricted references as Karate's quoted placeholders, without eval.
  const normalized = text.replace(
    /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|([:,[]\s*)([a-zA-Z_]\w*(?:\.\w+|\[\d+\])*)(?=\s*[,}\]])/g,
    (token, prefix, name) => !name || ['true', 'false', 'null'].includes(name)
      ? token : prefix + JSON.stringify(`#(${name})`),
  );
  return JSON5.parse(normalized, (key, item: unknown) => {
    if (key === '__proto__' || (typeof item === 'number' && !Number.isFinite(item))) {
      throw new SyntaxError('Unsupported literal');
    }
    return item;
  });
}

// Resolve only complete placeholder values, never arbitrary JavaScript.
export function encode(value: unknown, scope: Scope): string | undefined {
  if (typeof value === 'string') {
    const embedded = /^#\((.+)\)$/.exec(value);
    if (embedded) {
      const ref = reference(embedded[1].trim(), scope);
      if (!ref) return;
      return ref.startsWith('v') || ref.startsWith('qeEnv(') ? ref : `requiredValue(${ref})`;
    }
    if (/#\(|^##?[\w?[]|<[\w.-]+>/.test(value)) return;
  }
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const array = Array.isArray(value);
  const entries: string[] = [];
  for (const [key, item] of Object.entries(value)) {
    if (key.includes('#(')) return;
    const part = encode(item, scope);
    if (!part) return;
    entries.push(array ? part : `${JSON.stringify(key)}:${part}`);
  }
  return array ? `[${entries.join(',')}]` : `{${entries.join(',')}}`;
}

// Calls are deliberately restricted to declarations. A deferred request or
// assertion must reuse the binding rather than reevaluate a clock or random source.
export function definition(text:string,scope:Scope):Value|undefined {
  const lookup=(name:string):Value|undefined=>{
    const code=reference(name,scope);
    if(!code) return;
    const stringLength=name.endsWith('.length') && scope.types.get(name.slice(0,-7))==='string';
    return {code,type:scope.types.get(name)??(name==='responseStatus'||stringLength?'number':'unknown')};
  };
  const value=lookup(text);
  if(value) return value;
  try {
    const data=literal(text);
    const code=encode(data,scope);
    if(!code) return;
    if(Array.isArray(data)) return {code,type:'array'};
    if(typeof data==='string' && !data.startsWith('#(')) return {code,type:'string'};
    if(typeof data==='boolean') return {code,type:'boolean'};
    if(typeof data==='number') return {code,type:'number'};
    return {code,type:'unknown'};
  } catch {
    return scalar(text,lookup,scope.types);
  }
}

export function expression(input: string, scope: Scope): string | undefined {
  const text = input.trim();
  const ref = reference(text, scope);
  if (ref) return ref;
  try {
    return encode(literal(text), scope);
  } catch {
    return undefined;
  }
}

export function pathSegments(text: string, scope: Scope): string[] | undefined {
  const parts = text.split(/,(?=(?:[^'"]|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")*$)/);
  const result: string[] = [];
  for (const part of parts) {
    const value = expression(part, scope);
    if (!value || /^[{[]/.test(value)) return;
    result.push(`encodeURIComponent(String(${value}))`);
  }
  return result;
}


