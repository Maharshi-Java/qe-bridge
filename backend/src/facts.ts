import ts from 'typescript';
import { bound } from './archive.js';
import type { ProjectFile } from './project.js';

// Conservative structural subset. Never expand entities, load a schema or open a URI.
function xml(text: string) {
  const stack: string[] = [];
  let roots = 0;
  const source = text.trim().replace(/^<\?xml\s[^?]*\?>/, '').replace(/<!--[\s\S]*?-->/g, '');
  if (/<!|<\?|&(?!(?:amp|lt|gt|quot|apos);)/.test(source)) return 'UNSUPPORTED';
  for (const token of source.split(/(?=<)|(?<=>)/)) {
    if (!token.startsWith('<')) {
      if (token.trim() && !stack.length) return 'INVALID';
      continue;
    }
    const tag = /^<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>$/.exec(token);
    if (!tag || !/^[a-z_:]/i.test(tag[2])) return 'INVALID';
    if (tag[1]) {
      if (tag[3] || tag[4] || stack.pop() !== tag[2]) return 'INVALID';
    } else {
      if (!stack.length) roots++;
      if (!tag[4]) stack.push(tag[2]);
      if (stack.length > 128) return 'UNSUPPORTED';
    }
  }
  return roots === 1 && !stack.length ? 'VALID' : 'INVALID';
}

function data(file: ProjectFile) {
  const text = file.source!;
  if (/\.json$/i.test(file.path)) {
    try { JSON.parse(text); return 'VALID'; } catch { return 'INVALID'; }
  }
  if (/\.xml$/i.test(file.path)) return xml(text);
  const rows = text.trim().split(/\r\n?|\n/);
  if (!text.trim()) return 'INVALID';
  let width = 0;
  for (const row of rows) {
    if (!/^(?:"(?:[^"]|"")*"|[^",]*)(?:,(?:"(?:[^"]|"")*"|[^",]*))*$/.test(row)) return 'INVALID';
    const count = row.replace(/"(?:[^"]|"")*"/g, '').split(',').length;
    if (width && count !== width) return 'INVALID';
    width = count;
  }
  return 'VALID';
}

interface Declaration {
  name: string; parameters: string[]; exported: boolean; returns: string[]; line: number;
}
interface Binding { name: string; line: number; literal?: boolean | number; manual: boolean }
export interface Facts {
  returnedEnvironment?: {binding:string;variable:string;line:number}[];
  systemDeclaration?:number;
  path: string; declarations: Declaration[]; bindings: Binding[]; environment: string[];
  baseUrls: string[]; authentication: string[]; classes: string[];
  resourceRoots: string[]; warnings: string[]; dataStatus?: string; dynamic: boolean;
}

function scripts(text: string, facts: Facts) {
  const tree = ts.createSourceFile('helper.js', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const line = (n: ts.Node) => tree.getLineAndCharacterOfPosition(n.getStart()).line + 1;
  const names = (n: ts.ObjectLiteralExpression) => n.properties.flatMap(p =>
    p.name && ts.isIdentifier(p.name) ? [p.name.text] : []);
  const visit = (n: ts.Node, depth: number) => {
    bound(depth, 128);
    if (ts.isVariableDeclaration(n) || ts.isPropertyAssignment(n) ||
      (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left))) {
      const name = ts.isBinaryExpression(n) ? n.left.getText() : n.name.getText();
      const value = ts.isBinaryExpression(n) ? n.right : n.initializer;
      if (/^[\w$.]+$/.test(name)) {
        const literal = value && ts.isNumericLiteral(value) && /^\d{1,5}$/.test(value.text) ? Number(value.text)
          : value?.kind === ts.SyntaxKind.TrueKeyword ? true : value?.kind === ts.SyntaxKind.FalseKeyword ? false : undefined;
        facts.bindings.push({ name, line: line(n), literal: /token|key|secret|pass|auth/i.test(name) ? undefined : literal,
          manual: literal === undefined || /token|key|secret|pass|auth/i.test(name) });
        if (!value || (!ts.isLiteralExpression(value) && !ts.isObjectLiteralExpression(value) && literal === undefined)) facts.dynamic = true;
      }
    }
    if (ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n)) {
      const parent = n.parent;
      const alias = ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) ? parent.name.getText()
        : ts.isBinaryExpression(parent) ? parent.left.getText() : undefined;
      const name = alias ?? n.name?.getText() ?? 'anonymous';
      let body = n.body;
      if (body && ts.isBlock(body)) body = body.statements.find(ts.isReturnStatement)?.expression;
      if (body && ts.isParenthesizedExpression(body)) body = body.expression;
      if (/^[\w$.]+$/.test(name)) facts.declarations.push({
        name, line: line(n), parameters: n.parameters.map(p => ts.isIdentifier(p.name) ? p.name.text : '?'),
        exported: /^((module\.)?exports)(\.|$)/.test(name) || !!n.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)
          || (ts.isVariableDeclaration(parent) && ts.isVariableStatement(parent.parent.parent)
            && !!parent.parent.parent.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)),
        returns: body && ts.isObjectLiteralExpression(body) ? names(body) : [],
      });
    }
    ts.forEachChild(n, child => visit(child, depth + 1));
  };
  visit(tree, 0);
  if(!/(?:^|\/)karate-config\.js$/i.test(facts.path) || tree.statements.length!==1 ||
    (tree as ts.SourceFile & {parseDiagnostics?:readonly unknown[]}).parseDiagnostics?.length) return;
  const fn=tree.statements[0];
  if(!ts.isFunctionDeclaration(fn) || fn.name?.text!=='fn' || fn.parameters.length || !fn.body) return;
  const statements=fn.body.statements;
  const last=statements.at(-1);
  if(!last || !ts.isReturnStatement(last) || !last.expression || !ts.isObjectLiteralExpression(last.expression)) return;
  // Never infer values through branches, alternate returns, computed properties or aliases.
  const system=statements.find(s=>/^(?:var|const|let)\s+System\s*=\s*Java\.type\(\s*(['"])java\.lang\.System\1\s*\);?$/.test(s.getText()));
  let unsafe=false;
  function inspect(node:ts.Node){
    if(ts.isReturnStatement(node) && node!==last) unsafe=true;
    if(ts.isIdentifier(node) && node.text==='Java' &&
      !(system && ts.isPropertyAccessExpression(node.parent) && node.parent.name.text==='type' &&
        node.getStart()>=system.getStart() && node.end<=system.end)) unsafe=true;
    if(ts.isIdentifier(node) && node.text==='System' && !(system && ts.isVariableDeclaration(node.parent) && node.parent.name===node && node.parent.parent.parent===system) &&
       !(ts.isPropertyAccessExpression(node.parent) && node.parent.expression===node &&
         node.parent.name.text==='getenv' && ts.isCallExpression(node.parent.parent) &&
         node.parent.parent.expression===node.parent)) unsafe=true;
    ts.forEachChild(node,inspect);
  }
  inspect(fn.body);
  if(unsafe) return;
  if(system) facts.systemDeclaration=line(system);
  const seen=new Set<string>();
  const mappings=[];
  for(const prop of last.expression.properties){
    if(!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) return;
    const binding=prop.name.text;
    if(seen.has(binding) || binding in Object.prototype) return;
    seen.add(binding);
    const value=prop.initializer.getText();
    const variable=(system && /^System\.getenv\(\s*(['"])([A-Z][A-Z0-9_]{0,63})\1\s*\)$/.exec(value)?.[2]) ||
      /^process\.env\.([A-Z][A-Z0-9_]{0,63})$/.exec(value)?.[1];
    if(variable && /^(?:TEST|QA|E2E|CONDUIT)_/.test(variable) &&
      !/^(?:response\w*|baseUrl|karate|true|false|null|undefined|__\w+)$/.test(binding))
      mappings.push({binding,variable,line:line(prop)});
  }
  facts.returnedEnvironment=mappings;
}

function build(text: string, facts: Facts) {
  const base = facts.path.split('/').slice(0, -1);
  const dirs: string[] = [];
  if (/pom\.xml$/i.test(facts.path)) {
    if (xml(text) !== 'VALID') { facts.warnings.push('Unsupported build XML'); return; }
    const clean = text.replace(/<!--[\s\S]*?-->/g, '');
    for (const block of clean.matchAll(/<testResource\s*>([\s\S]*?)<\/testResource>/g)) {
      const dir = /<directory>\s*([^<]+)<\/directory>/.exec(block[1])?.[1];
      if (dir) dirs.push(dir.trim().replace(/^\$\{(?:project\.)?basedir}\//, ''));
      else facts.warnings.push('Manual test resource mapping');
    }
  } else {
    const clean = text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    for (const m of clean.matchAll(/\b(?:test\.resources\.|resources\.)?srcDirs?\b([^;\n}]+)/g)) {
      const context = clean.slice(Math.max(0, m.index - 256), m.index) + m[0];
      if (!/\btest\b/.test(context) || !/\bresources\b/.test(context)) continue;
      const values = Array.from(m[1].matchAll(/['"]([^'"]+)['"]/g));
      if (!values.length || /[+$]/.test(m[1])) facts.warnings.push('Dynamic Gradle resources');
      else dirs.push(...values.map(v => v[1]));
    }
  }
  for (const dir of dirs) {
    if (!/^[\w.-]+(?:\/[\w.-]+)*\/?$/.test(dir) || dir.split('/').includes('..')) {
      facts.warnings.push('Unsafe or dynamic resource directory');
      continue;
    }
    facts.resourceRoots.push([...base, ...dir.split('/').filter(v => v && v !== '.')].join('/'));
  }
}

export function inspectFile(file: ProjectFile): Facts {
  const text = file.source!;
  const facts: Facts = { path: file.path, declarations: [], bindings: [], environment: [], baseUrls: [],
    authentication: [], classes: [], resourceRoots: [], warnings: [], dynamic: false };
  if (file.classification === 'BUILD_CONFIGURATION') build(text, facts);
  if (file.classification === 'TEST_DATA') {
    facts.dataStatus = data(file);
    if (facts.dataStatus !== 'VALID') facts.warnings.push('Invalid or unsupported data structure');
    return facts;
  }
  if (/\.m?js$/i.test(file.path)) {
    try { scripts(text, facts); } catch { facts.warnings.push('Script declaration analysis incomplete'); }
  }
  if (/\.java$/i.test(file.path)) {
    const clean = text.replace(/\/\*[\s\S]*?\*\//g, s => s.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');
    const pkg = /\bpackage\s+([\w.]+)\s*;/.exec(clean)?.[1];
    for (const m of clean.matchAll(/\bclass\s+(\w+)/g)) facts.classes.push(pkg ? pkg + '.' + m[1] : m[1]);
    clean.split('\n').forEach((row, i) => {
      for (const m of row.matchAll(/\b(public|protected|private)\s+(?:static\s+)?[\w.<>[\]]+\s+(\w+)\s*\(([^)]*)\)/g)) {
        facts.declarations.push({ name: m[2], line: i + 1, exported: m[1] === 'public',
          parameters: m[3].split(',').map(p => p.trim().split(/\s+/).pop()!).filter(Boolean), returns: [] });
      }
    });
  }
  if (/\.properties$/i.test(file.path)) text.split('\n').forEach((row, i) => {
    const m = /^\s*([\w.-]+)\s*[:=]\s*(.*)$/.exec(row.trim());
    if (!m) return;
    const literal = /^(true|false|\d{1,5})$/.test(m[2]) && !/token|key|secret|pass|auth/i.test(m[1])
      ? m[2] === 'true' ? true : m[2] === 'false' ? false : Number(m[2]) : undefined;
    facts.bindings.push({ name: m[1], line: i + 1, literal, manual: literal === undefined });
  });
  if (/\.ya?ml$/i.test(file.path)) facts.warnings.push('Manual YAML mapping required');
  if (!['CONFIGURATION','HELPER','BUILD_CONFIGURATION'].includes(file.classification)) return facts;
  const names = (pattern: RegExp) => [...new Set(Array.from(text.matchAll(pattern), m => m[1]))];
  facts.environment = names(/\b(karate\.env|karate\.properties(?:\.\w+)?|process\.env(?:\.\w+)?)\b/g);
  facts.environment.push(...names(/(?:System\.getenv\(\s*['"]|\$\{|karate\.properties\[['"])([\w.-]+)/g));
  facts.baseUrls = names(/\b(\w*base_?url\w*)\b/gi);
  facts.authentication = names(/\b(auth(?:entication)?(?:Helper|Config)?|oauth|authorization)\b/gi);
  facts.dynamic ||= !!facts.environment.length || facts.warnings.some(w => /dynamic/i.test(w));
  if (facts.dynamic || facts.bindings.some(b => b.manual)) facts.warnings.push('Manual configuration or value mapping required');
  return facts;
}
