import {createHash} from 'node:crypto';
import type {ProjectFile} from './project.js';

// A deliberately small data-only grammar shared by admission and linking.
// No evaluation, computed keys, escapes, duplicate writes or trailing statements.
export function staticConfig(source:string, allowed:ReadonlySet<string>=new Set()){
  if(/[\u2028\u2029]/.test(source)) return;
  const statements=source.split(/\r\n?|\n/).map((text,index)=>({text:text.trim(),line:index+1}))
    .filter(s=>s.text && !s.text.startsWith('//'));
  const name=/^(?:var|let|const)\s+([a-zA-Z_]\w*)\s*=\s*\{\s*\};?$/.exec(statements[1]?.text??'')?.[1];
  if(!name || name==='process' || statements.length<5 || statements.length>132 ||
    !/^function\s+fn\s*\(\s*\)\s*\{$/.test(statements[0].text) ||
    /^return\s+(\w+);?$/.exec(statements.at(-2)!.text)?.[1]!==name || statements.at(-1)!.text!=='}') return;
  const fields=new Map<string,{line:number;value?:string;env?:string}>();
  for(const {text,line} of statements.slice(2,-2)){
    if(!text.startsWith(name+'.')) return;
    const m=/^\w+\.([a-zA-Z_]\w*)\s*=\s*(?:(['"])([^'"\\\u2028\u2029]*)\2|process\.env\.(TEST_[A-Z0-9_]+));?$/.exec(text);
    if(!m || m[1] in Object.prototype || fields.has(m[1]) || (m[4] && !allowed.has(m[4]))) return;
    fields.set(m[1],{line,value:m[3],env:m[4]});
  }
  return fields;
}

export function configReader(file:ProjectFile){
  if(!file.source) return;
  const fields=staticConfig(file.source,new Set(file.remediations?.map(r=>r.variable)));
  if(!fields) return;
  const destinations=new Map<string,string>();
  const entries:string[]=[];
  const id=createHash('sha256').update(file.path).digest('hex').slice(0,12).toUpperCase();
  for(const [key,field] of fields){
    let env=field.env;
    if(field.value && /^https?:\/\//i.test(field.value)){
      env='QE_URL_'+id+'_'+field.line;
      destinations.set(key,env);
    }
    const value=env?'required(process.env.'+env+', "'+env+'")':JSON.stringify(field.value);
    entries.push('    ['+JSON.stringify(key)+']: '+value+',');
  }
  const content=[
    'function required(value: string | undefined, name: string): string {',
    '  if (!value) throw new Error("Missing required configuration " + name);',
    '  return value;',
    '}',
    'export function load() {',
    '  return {', ...entries, '  };',
    '}','',
  ].join('\n');
  return {content,fields:[...fields.keys()],destinations};
}
