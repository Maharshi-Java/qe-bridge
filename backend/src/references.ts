import type { ProjectFile } from './project.js';
import { bound } from './archive.js';

type Operation = 'CALL' | 'CALL_ONCE' | 'KARATE_CALL' | 'CALL_SINGLE' | 'READ' | 'JAVA_TYPE' | 'RESOURCE';
export interface Candidate {
  sourceId: string; sourcePath: string; scenarioId?: string; stepId?: string; line: number;
  syntax: string; operation: Operation; value?: string; authentication: boolean; unsupported?: boolean;
}
// Preserve raw backslashes so the resolver blocks Windows paths without decoding escapes.
const literal = /^(?:'([^'\r\n]*)'|"([^"\r\n]*)")$/;
function constant(text: string, vars: Map<string, string>) {
  const quoted = literal.exec(text.trim());
  const value = quoted ? quoted[1] ?? quoted[2] : vars.get(text.trim());
  return value && !/[<>]|\$\{|#\(/.test(value) ? value : undefined;
}

// Keep offsets intact while hiding quoted strings and comments from call recognition.
function mask(text: string) {
  return text.replace(/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g,
    token => token.replace(/[^\n]/g, token.startsWith('/') ? ' ' : '~'));
}

export function candidates(file: ProjectFile, refs: Candidate[]) {
  if (!file.source || !['FEATURE','HELPER','CONFIGURATION','RUNNER'].includes(file.classification)) return;
  const feature = file.feature;
  const locations = new Map<number, { stepId: string; scenarioId?: string }>();
  for (const s of feature?.background?.steps ?? []) locations.set(s.line, { stepId: s.stepId });
  for (const scenario of feature?.scenarios ?? []) {
    for (const s of scenario.steps) locations.set(s.line, { scenarioId: scenario.scenarioId, stepId: s.stepId });
  }
  const rows = file.source.split(/\r\n?|\n/);
  const documents=new Map<number,{stepId:string;scenarioId?:string}>();
  for(const scenario of feature?.scenarios??[]) for(const step of scenario.steps){
    const doc=step.docString;
    if(doc) doc.content.split('\n').forEach((_,i)=>documents.set(doc.line+i+1,locations.get(step.line)!));
  }
  const masks = mask(rows.join('\n')).split('\n');
  let vars = new Map<string, string>();
  let loaded = new Map<string, string>();
  const backgroundLoaded = new Map<string, string>();
  const background = new Map<string, string>();
  let inBackground = false;
  for (let i = 0; i < rows.length; i++) {
    const line = i + 1;
    const location = locations.get(line) ?? documents.get(line);
    let text = rows[i], code = masks[i];
    if (/^\s*(?:#|\/\/)/.test(text)) continue;
    if (/^\s*Background:/.test(text)) inBackground = true;
    if (/^\s*(?:Scenario(?: Outline| Template)?|Example|Scenario Template):/.test(text)) {
      inBackground = false;
      vars = new Map(background);
      loaded = new Map(backgroundLoaded);
    }
    // Join bounded split invocations, without swallowing the next Karate step.
    for (let j = 0; j < 7 && i + 1 < rows.length && /(?:\(|\bcall(?:once)?|\bread|=|,|\(\s*~+)\s*$/.test(code)
        && !locations.has(i + 2) && !/^\s*(?:Scenario|Background|Examples)\b/.test(rows[i + 1]); j++) {
      text += '\n' + rows[++i];
      code += '\n' + masks[i];
    }
    if (!code.trim()) continue;
    bound(text.length, 16384);
    const reset = () => {
      vars.clear();
      loaded.clear();
      if (inBackground) {
        background.clear();
        backgroundLoaded.clear();
      }
    };
    if (/^\s*(?:\*|Given|When|Then|And|But)\s+(?:eval|set|remove)\b/.test(code)) reset();
    const add = (operation: Operation, offset: number, end: number, value?: string, unsupported = false) => {
      bound(refs.length + 1, 5000);
      const prefix = text.slice(0, offset);
      const startLine = line + prefix.split('\n').length - 1;
      const syntax = text.slice(offset, end).trim();
      bound(syntax.length, 8192);
      refs.push({ sourceId: file.id, sourcePath: file.path, ...location, line: startLine, syntax, operation, value,
        authentication: /\b(?:auth(?:entication)?(?:Helper|Config)?|oauth|authorization)\s*[:=]\s*$/i.test(prefix), unsupported });
    };
    const spans: [number, number][] = [];
    const calls = /\b(callonce\s+read|call\s+read|karate\.callSingle|karate\.call|karate\.read|Java\.type|read)\s*\(/g;
    for (const m of code.matchAll(calls)) {
      const op = m[1];
      const operation = op.startsWith('callonce') ? 'CALL_ONCE' : op.startsWith('call') ? 'CALL'
        : op === 'karate.callSingle' ? 'CALL_SINGLE' : op === 'karate.call' ? 'KARATE_CALL'
        : op === 'Java.type' ? 'JAVA_TYPE' : 'READ';
      const start = m.index + m[0].length;
      const rest = code.slice(start);
      const skip = operation === 'KARATE_CALL' ? /^\s*(?:true|false)\s*,/.exec(rest)?.[0].length ?? 0 : 0;
      const arg = start + skip;
      const stop = code.slice(arg).search(/[,)]/);
      const end = stop < 0 ? text.length : arg + stop;
      const value = stop < 0 ? undefined : constant(text.slice(arg, end), vars);
      add(operation, m.index, end + (code[end] === ')' ? 1 : 0), value, stop < 0);
      spans.push([m.index, end]);
    }
    const bare = /^\s*(?:\*|Given|When|Then|And|But)\s+(?:def\s+\w+\s*=\s*)?(callonce|call)\s+([^\s]+)/.exec(text);
    if (bare && !spans.length) {
      const start = bare[0].lastIndexOf(bare[1] + ' ');
      const offset = start < 0 ? text.indexOf(bare[1]) : start;
      add(bare[1] === 'callonce' ? 'CALL_ONCE' : 'CALL', offset, bare[0].length, loaded.get(bare[2]) ?? constant(bare[2], vars));
    }
    const def = location && /^\s*(?:\*|Given|When|Then|And|But)\s+def\s+(\w+)\s*=\s*([\s\S]+)$/.exec(text);
    if (def) {
      const assigned = /^read\s*\(\s*([^()]+)\s*\)$/.exec(def[2].trim());
      const value = constant(def[2], vars);
      const target = assigned ? constant(assigned[1], vars) : loaded.get(def[2].trim());
      const remember = (scope: Map<string, string>, path?: string) => {
        if (path) scope.set(def[1], path);
        else scope.delete(def[1]);
      };
      remember(vars, value);
      remember(loaded, target);
      if (inBackground) {
        remember(background, value);
        remember(backgroundLoaded, target);
      }
    }
    if (/^\s*(?:\*|Given|When|Then|And|But)\s+call(?:once)?\s/.test(code)) reset();
    if (!bare && !def) {
      for (const m of text.matchAll(/(?:classpath|this):[^\s'",)]+/g)) {
        if (!spans.some(([a,b]) => m.index >= a && m.index <= b) && code[m.index] !== ' ') {
          add('RESOURCE', m.index, m.index + m[0].length, constant("'" + m[0] + "'", vars));
        }
      }
    }
  }
}
