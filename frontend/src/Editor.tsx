import { useEffect, useRef } from 'react';
import { editor, languages, MarkerSeverity, type Environment } from 'monaco-editor/editor';
import 'monaco-editor/features/codeEditor/register';
import 'monaco-editor/features/clipboard/register';
import 'monaco-editor/features/find/register';
import 'monaco-editor/features/bracketMatching/register';
import 'monaco-editor/features/codicon/register';
import 'monaco-editor/languages/definitions/typescript/register';
import Worker from 'monaco-editor/editor/editor.worker?worker';
import type { ValidationDiagnostic } from '@qe-bridge/conversion-core';

(self as typeof self & { MonacoEnvironment: Environment }).MonacoEnvironment = { getWorker: () => new Worker() };
languages.register({ id: 'karate' });
languages.setMonarchTokensProvider('karate', {
  tokenizer: {
    root: [
      [/^\s*#.*/, 'comment'], [/@[\w-]+/, 'annotation'],
      [/(Scenario Outline|Scenario|Feature|Background|Examples):/, 'keyword'],
      [/\b(Given|When|Then|And|But)\b|\*/, 'keyword'],
      [/\b(def|path|url|method|status|match|request|assert|param|header|contains|each)\b/, 'type'],
      [/'[^']*'|"[^"]*"/, 'string'], [/\b\d+\b/, 'number'],
    ],
  },
});
editor.defineTheme('bridge', {
  base: 'vs-dark', inherit: true,
  rules: [
    { token: 'keyword', foreground: 'b6a1ff' }, { token: 'type', foreground: '7dc6ff' },
    { token: 'annotation', foreground: 'f5bb76' }, { token: 'string', foreground: '87dfc0' },
    { token: 'number', foreground: 'ffbe8a' }, { token: 'comment', foreground: '9caabe' },
    { token: 'identifier', foreground: 'dce5f6' },
  ],
  colors: {
    'editor.background': '#111a2b', 'editor.foreground': '#dce5f6',
    'editorLineNumber.foreground': '#7486a3', 'editorLineNumber.activeForeground': '#b6c3df',
    'editor.lineHighlightBackground': '#19253a', 'editor.selectionBackground': '#3b4778',
    'editorIndentGuide.background1': '#273349', 'editorCursor.foreground': '#ddd8ff',
  },
});

export interface Jump { side: 'source' | 'output'; line: number }
interface Props {
  side: Jump['side'];
  value: string;
  onChange: (text: string) => void;
  readOnly: boolean;
  jump?: Jump;
  diagnostics?: ValidationDiagnostic[];
}

export default function Editor({ side, value, onChange, readOnly, jump, diagnostics }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<editor.IStandaloneCodeEditor | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const syncing = useRef(false);

  useEffect(() => {
    const source = side === 'source';
    const view = editor.create(host.current!, {
      theme: 'bridge', language: source ? 'karate' : 'typescript',
      ariaLabel: source ? 'Karate source' : 'Playwright output',
      minimap: { enabled: false }, automaticLayout: true, scrollBeyondLastLine: false,
      fontSize: 14, lineHeight: 22, fontFamily: 'Consolas, "Liberation Mono", monospace',
      tabSize: 2, lineNumbersMinChars: 3, padding: { top: 16, bottom: 12 },
      folding: false, wordWrap: 'on', wrappingIndent: 'indent', links: false,
      scrollbar: { verticalScrollbarSize: 9, horizontalScrollbarSize: 9, alwaysConsumeMouseWheel: false },
      renderLineHighlight: 'line', renderLineHighlightOnlyWhenFocus: true, contextmenu: false,
      stickyScroll: { enabled: false }, overviewRulerBorder: false, unicodeHighlight: { ambiguousCharacters: false },
    });
    instance.current = view;
    const subscription = view.onDidChangeModelContent(() => {
      if (!syncing.current) change.current(view.getValue());
    });
    return () => {
      subscription.dispose();
      const model = view.getModel();
      view.dispose();
      model?.dispose();
      instance.current = null;
    };
  }, [side]);
  useEffect(() => {
    const view = instance.current!;
    view.updateOptions({ readOnly });
    if (view.getValue() !== value) {
      syncing.current = true;
      view.setValue(value);
      syncing.current = false;
      view.setScrollTop(0);
    }
  }, [value, readOnly]);
  useEffect(() => {
    const model = instance.current!.getModel()!;
    editor.setModelMarkers(model, 'backend', (diagnostics ?? []).filter(d => d.line > 0).map(d => ({
      severity: MarkerSeverity.Error, message: 'TS' + d.code + ' ' + d.message,
      startLineNumber: d.line, endLineNumber: d.line, startColumn: d.column, endColumn: d.column + 1,
    })));
  }, [diagnostics]);
  useEffect(() => {
    if (jump?.side !== side) return;
    const view = instance.current!;
    view.setSelection({ startLineNumber: jump.line, startColumn: 1, endLineNumber: jump.line,
      endColumn: view.getModel()!.getLineMaxColumn(jump.line) });
    view.revealLineInCenter(jump.line);
    host.current?.scrollIntoView({ block: 'nearest' });
    view.focus();
  }, [jump, side]);
  return <div className="editor" data-testid={side} ref={host}/>;
}
