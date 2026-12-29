import ts from 'typescript';

export interface GeneratedLocation {
  line: number;
  column: number;
}

export interface ValidationDiagnostic extends GeneratedLocation {
  phase: 'SYNTAX' | 'TYPE';
  code: number;
  message: string;
  stepId?: string;
  sourceLine?: number;
  executionId?: string;
}

export function location(file: ts.SourceFile, position: number): GeneratedLocation {
  const { line, character } = file.getLineAndCharacterOfPosition(position);
  return { line: line + 1, column: character + 1 };
}

// Create a fresh, in-memory root on every pass. The compiler reads declarations
// from the workspace but never emits, imports or runs the generated program.
export function analyzeTypeScript(code: string, typeCheck: boolean) {
  const filename = ts.sys.getCurrentDirectory().replaceAll('\\', '/') + '/qe-validation.spec.ts';
  const file = ts.createSourceFile(filename, code, ts.ScriptTarget.ES2022, true);
  const options = compilerOptions(typeCheck);
  const host = ts.createCompilerHost(options);
  const get = host.getSourceFile.bind(host);
  host.getSourceFile = (name, ...args) => name.replaceAll('\\', '/') === filename ? file : get(name, ...args);
  const program = ts.createProgram([filename], options, host);
  const diagnostics: ValidationDiagnostic[] = [];
  function collect(items: readonly ts.Diagnostic[], phase: ValidationDiagnostic['phase']) {
    for (const d of items) {
      if (d.category !== ts.DiagnosticCategory.Error) continue;
      const pos = d.file === file && d.start !== undefined ? location(file, d.start) : { line: 0, column: 0 };
      diagnostics.push({ ...pos, phase, code: d.code, message: ts.flattenDiagnosticMessageText(d.messageText, ' ') });
    }
  }
  collect(program.getSyntacticDiagnostics(file), 'SYNTAX');
  const syntaxValid = !diagnostics.length;
  if (typeCheck) {
    collect(program.getOptionsDiagnostics(), 'TYPE');
    collect(program.getGlobalDiagnostics(), 'TYPE');
    collect(program.getSemanticDiagnostics(file), 'TYPE');
  }
  return { file, results: {
    syntaxValid, typeChecked: typeCheck,
    typeValid: typeCheck ? !diagnostics.some(d => d.phase === 'TYPE') : null,
    diagnostics,
  } };
}

// Uploaded validation input may reference only dependencies used by emitted
// specs. Reject compiler directives and non-local module resolution up front.
export function allowedValidationImports(code: string): boolean {
  const allowed = new Set(['@playwright/test', 'node:util']);
  const refs = ts.preProcessFile(code, true, true);
  if (refs.referencedFiles.length || refs.typeReferenceDirectives.length || refs.libReferenceDirectives.length
    || refs.importedFiles.some(ref => !allowed.has(ref.fileName))
    || /@(?:jsxImportSource|ts-nocheck|ts-ignore|ts-expect-error)\b/i.test(code)) return false;
  const file = ts.createSourceFile('uploaded.ts', code, ts.ScriptTarget.ES2022, true);
  function unsafe(node: ts.Node): boolean {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const spec = node.moduleSpecifier;
      if (spec && (!ts.isStringLiteral(spec) || !allowed.has(spec.text))) return true;
    }
    if (ts.isImportEqualsDeclaration(node) || ts.isImportTypeNode(node)
      || node.kind === ts.SyntaxKind.ImportKeyword || ts.isModuleDeclaration(node)) return true;
    return ts.forEachChild(node, unsafeChild) === true;
  }
  function unsafeChild(node: ts.Node) {
    return unsafe(node) || undefined;
  }
  return !unsafe(file);
}

export function compilerOptions(typeCheck: boolean): ts.CompilerOptions {
  return {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext,
    strict: true, noEmit: true, skipLibCheck: true, types: typeCheck ? ['node'] : [],
    noResolve: !typeCheck, noLib: !typeCheck,
  };
}
