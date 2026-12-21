import { useEffect, useRef, useState } from 'react';
import { EditorState, Compartment } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, defaultHighlightStyle, indentOnInput, syntaxHighlighting, type LanguageSupport } from '@codemirror/language';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { oneDark } from '@codemirror/theme-one-dark';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { rust } from '@codemirror/lang-rust';
import { sql } from '@codemirror/lang-sql';
import { cpp } from '@codemirror/lang-cpp';
import { java } from '@codemirror/lang-java';
import { php } from '@codemirror/lang-php';

interface CodeEditorProps {
  filePath: string;
  value: string;
  onChange: (nextValue: string) => void;
  onSave?: () => void;
  readOnly?: boolean;
}

function getLanguageExtension(filePath: string): LanguageSupport[] {
  const lower = filePath.toLowerCase();
  if (/\.(ts|mts|cts)$/.test(lower)) return [javascript({ typescript: true, jsx: false })];
  if (/\.tsx$/.test(lower)) return [javascript({ typescript: true, jsx: true })];
  if (/\.(js|mjs|cjs)$/.test(lower)) return [javascript({ typescript: false, jsx: false })];
  if (/\.jsx$/.test(lower)) return [javascript({ typescript: false, jsx: true })];
  if (/\.py$/.test(lower)) return [python()];
  if (/\.(html?|htm|svg)$/.test(lower)) return [html()];
  if (/\.(css|scss)$/.test(lower)) return [css()];
  if (/\.json$/.test(lower)) return [json()];
  if (/\.(md|markdown)$/.test(lower)) return [markdown()];
  if (/\.rs$/.test(lower)) return [rust()];
  if (/\.sql$/.test(lower)) return [sql()];
  if (/\.(c|cpp|cc|h|hpp)$/.test(lower)) return [cpp()];
  if (/\.java$/.test(lower)) return [java()];
  if (/\.php$/.test(lower)) return [php()];
  return [];
}

function isDarkModeActive(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
}

const LIGHT_EDITOR_THEME = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '12px',
    fontFamily: 'var(--font-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    backgroundColor: '#f8fafc',
    color: '#0f172a',
  },
  '.cm-gutters': {
    backgroundColor: '#f1f5f9',
    color: '#64748b',
    borderRight: '1px solid #e2e8f0',
  },
  '.cm-scroller': {
    overflow: 'auto',
    minHeight: '300px',
    maxHeight: '540px',
  },
});

const DARK_EDITOR_THEME = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '12px',
    fontFamily: 'var(--font-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    backgroundColor: '#020617',
  },
  '.cm-gutters': {
    backgroundColor: '#0f172a',
    borderRight: '1px solid #1e293b',
  },
  '.cm-scroller': {
    overflow: 'auto',
    minHeight: '300px',
    maxHeight: '540px',
  },
});

export function CodeEditor({ filePath, value, onChange, onSave, readOnly = false }: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const languageComp = useRef(new Compartment());
  const themeComp = useRef(new Compartment());
  const readOnlyComp = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;

  const [isDark, setIsDark] = useState(isDarkModeActive);

  useEffect(() => {
    const observer = new MutationObserver(() => {
      setIsDark(isDarkModeActive());
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);


  useEffect(() => {
    if (!hostRef.current) return;

    const saveShortcut = keymap.of([
      {
        key: 'Mod-s',
        run: () => {
          onSaveRef.current?.();
          return true;
        },
      },
    ]);

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        EditorView.lineWrapping,
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        history(),
        indentOnInput(),
        bracketMatching(),
        highlightSelectionMatches(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
        saveShortcut,
        languageComp.current.of(getLanguageExtension(filePath)),
        themeComp.current.of(isDark ? [oneDark, DARK_EDITOR_THEME] : [LIGHT_EDITOR_THEME]),
        readOnlyComp.current.of(EditorState.readOnly.of(readOnly)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
        EditorView.contentAttributes.of({ 'aria-label': `Code editor for ${filePath || 'file'}` }),
      ],
    });

    const view = new EditorView({
      state,
      parent: hostRef.current,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Intentionally initialize once and sync compartments/doc via dedicated effects
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentDoc = view.state.doc.toString();
    if (currentDoc !== value) {
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: value },
      });
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: languageComp.current.reconfigure(getLanguageExtension(filePath)),
    });
  }, [filePath]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeComp.current.reconfigure(isDark ? [oneDark, DARK_EDITOR_THEME] : [LIGHT_EDITOR_THEME]),
    });
  }, [isDark]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyComp.current.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly]);

  function insertSnippet(snippet: string, cursorOffsetBack = 0) {
    const view = viewRef.current;
    if (!view || readOnly) return;
    const { from, to } = view.state.selection.main;
    const anchor = from + snippet.length - cursorOffsetBack;
    view.dispatch({
      changes: { from, to, insert: snippet },
      selection: { anchor },
    });
    view.focus();
  }

  return (
    <div className="flex flex-col flex-1 min-h-[300px] w-full overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
      <div ref={hostRef} data-testid="code-editor" className="flex-1 min-h-[260px] w-full overflow-hidden" />
      {!readOnly && (
        <div
          aria-label="Mobile code symbols"
          className="md:hidden flex items-center gap-1 px-2 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 overflow-x-auto no-scrollbar shrink-0"
        >
          {(
            [
              ['Tab', '  ', 0],
              ['{ }', '{}', 1],
              ['( )', '()', 1],
              ['[ ]', '[]', 1],
              ['=>', '=> ', 0],
              ['"', '""', 1],
              ["'", "''", 1],
              [';', ';', 0],
              ['/', '/', 0],
              ['=', ' = ', 0],
            ] as const
          ).map(([label, snippet, offsetBack]) => (
            <button
              key={label}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertSnippet(snippet, offsetBack)}
              className="min-h-[36px] min-w-[38px] px-2.5 text-xs font-mono font-medium bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md shrink-0 active:scale-95 transition-transform"
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
