import ts from 'typescript';
import { posix } from 'node:path';
import { compilerOptions, location } from '@qe-bridge/conversion-core';
import { bound } from './archive.js';
import { RequestError } from './contracts.js';
import type { GeneratedInput } from './revision.js';

const root = '/qe-virtual/';
const options: ts.CompilerOptions = {
  ...compilerOptions(true), types: [], module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler, noEmit: true, skipLibCheck: true,
};

// Bootstrap installed declarations using fixed, trusted names only. No submitted
// path, import or compiler option reaches the host that can read the workspace.
function installed() {
  const anchor = ts.sys.getCurrentDirectory().replaceAll('\\','/') + '/qe-check.ts';
  const playwright = ts.resolveModuleName('@playwright/test', anchor, options, ts.sys).resolvedModule;
  const node = ts.resolveTypeReferenceDirective('node', anchor, options, ts.sys).resolvedTypeReferenceDirective;
  if (!playwright || !node?.resolvedFileName) throw new RequestError('INTERNAL');
  const roots = [playwright.resolvedFileName, node.resolvedFileName];
  const program = ts.createProgram(roots, options);
  const declarations = new Map<string,string>();
  for (const f of program.getSourceFiles()) if (f.isDeclarationFile) declarations.set(f.fileName, f.text);
  return { roots, declarations, playwright };
}
let standard: ReturnType<typeof installed> | undefined;

export function safeModule(path: string, name: string) {
  if (['@playwright/test','node:fs','node:util'].includes(name)) return true;
  if (!/^\.\.?\//.test(name) || /[:\\%?#]/.test(name)) return false;
  const relative = posix.join(posix.dirname(path), name);
  return !relative.startsWith('../') && relative !== '..' && !relative.split('/').includes('node_modules');
}
export function screen(path: string, text: string) {
  if (!path.endsWith('.ts')) return true;
  const refs = ts.preProcessFile(text, true, true);
  if (refs.referencedFiles.length || refs.libReferenceDirectives.length || refs.typeReferenceDirectives.length
    || /@(?:ts-ignore|ts-expect-error|ts-nocheck|jsxImportSource)|<reference\b/i.test(text)) return false;
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.ES2022, true);
  let nodes = 0, safe = true;
  function visit(n: ts.Node, depth: number) {
    bound(depth, 100);
    bound(++nodes, 30000);
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) {
      const spec = n.moduleSpecifier;
      if (spec && (!ts.isStringLiteral(spec) || !safeModule(path, spec.text))) safe = false;
    }
    if (ts.isImportEqualsDeclaration(n) || ts.isImportTypeNode(n) || ts.isModuleDeclaration(n)
      || n.kind === ts.SyntaxKind.ImportKeyword || (ts.isCallExpression(n) && ts.isIdentifier(n.expression)
        && ['require','eval','Function'].includes(n.expression.text))) safe = false;
    ts.forEachChild(n, child => visit(child, depth + 1));
  }
  visit(source, 0);
  return safe;
}

export function compile(files: GeneratedInput[]) {
  const { declarations, roots, playwright } = standard ??= installed();
  const sources = new Map<string, ts.SourceFile>();
  for (const f of files) if (f.path.endsWith('.ts')) {
    sources.set(root + f.path, ts.createSourceFile(root + f.path, f.content, ts.ScriptTarget.ES2022, true));
  }
  const host: ts.CompilerHost = {
    fileExists: p => sources.has(p) || declarations.has(p),
    readFile: p => sources.get(p)?.text ?? declarations.get(p),
    getSourceFile: (p, language) => {
      if (sources.has(p)) return sources.get(p);
      const text = declarations.get(p);
      return text === undefined ? undefined : ts.createSourceFile(p, text, language);
    },
    getDefaultLibFileName: () => ts.getDefaultLibFilePath(options).replaceAll('\\','/'),
    getCurrentDirectory: () => root, getCanonicalFileName: name => name, useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n', writeFile: () => { throw new RequestError('INTERNAL'); },
    resolveModuleNames: (names, from) => names.map(name => {
      if (!sources.has(from)) {
        // TypeScript's normal lookup here sees only the preloaded declarations.
        return ts.resolveModuleName(name, from, options, { fileExists: p => declarations.has(p),
          readFile: p => declarations.get(p) }).resolvedModule;
      }
      if (name === '@playwright/test') return playwright;
      if (!name.startsWith('.') || !safeModule(from.slice(root.length), name)) return;
      const target = posix.join(posix.dirname(from), name).replace(/\.js$/, '');
      const resolvedFileName = [target + '.ts', target + '/index.ts'].find(p => sources.has(p));
      return resolvedFileName ? { resolvedFileName, extension: ts.Extension.Ts } : undefined;
    }),
  };
  const program = ts.createProgram([...roots, ...sources.keys()], options, host);
  const diagnostics: { path: string; line: number; column: number; phase: 'SYNTAX'|'TYPE'; code: number;
    message: string; source?: string; sourceLine?: number; stepId?: string }[] = [];
  function collect(list: readonly ts.Diagnostic[], phase: 'SYNTAX'|'TYPE') {
    for (const d of list) {
      if (d.category !== ts.DiagnosticCategory.Error) continue;
      bound(diagnostics.length + 1, 1000);
      const path = d.file?.fileName.startsWith(root) ? d.file.fileName.slice(root.length) : '';
      // Compiler messages can include user-supplied literal values.
      const messages: Record<number,string> = {
        2307:'Module or declaration missing', 2305:'Export missing', 2304:'Unknown name',
        2322:'Incompatible assignment', 2345:'Incompatible argument', 2554:'Incorrect argument count',
        2339:'Unknown property', 2451:'Duplicate declaration', 7006:'Missing parameter type',
      };
      diagnostics.push({ path, ...(d.file && d.start !== undefined ? location(d.file,d.start) : { line:0,column:0 }),
        phase, code:d.code, message: messages[d.code] ?? (phase === 'SYNTAX' ? 'Invalid TypeScript syntax' : 'TypeScript type error') });
    }
  }
  collect(program.getOptionsDiagnostics(), 'TYPE');
  collect(program.getGlobalDiagnostics(), 'TYPE');
  for (const file of sources.values()) {
    collect(program.getSyntacticDiagnostics(file), 'SYNTAX');
    collect(program.getSemanticDiagnostics(file), 'TYPE');
  }
  return { syntaxValid: !diagnostics.some(d => d.phase === 'SYNTAX'), typeChecked:true,
    typeValid: !diagnostics.some(d => d.phase === 'TYPE'), diagnostics };
}
