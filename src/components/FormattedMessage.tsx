import type { ReactNode } from 'react';

function renderInline(text: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  // Match inline code (`...`) or bold (**...**)
  const regex = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      tokens.push(text.slice(lastIdx, match.index));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      tokens.push(
        <code
          key={key++}
          className="px-1 py-0.5 mx-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[12px] text-slate-900 dark:text-slate-100"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      tokens.push(
        <strong key={key++} className="font-semibold text-slate-900 dark:text-slate-100">
          {token.slice(2, -2)}
        </strong>
      );
    }
    lastIdx = regex.lastIndex;
  }

  if (lastIdx < text.length) {
    tokens.push(text.slice(lastIdx));
  }
  return tokens;
}

export function FormattedMessage({ content }: { content: string }) {
  const lines = content.split('\n');
  const blocks: ReactNode[] = [];
  let inCodeBlock = false;
  let codeLines: string[] = [];
  let key = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim().startsWith('```')) {
      if (!inCodeBlock) {
        inCodeBlock = true;
        codeLines = [];
      } else {
        inCodeBlock = false;
        blocks.push(
          <pre
            key={key++}
            className="my-1.5 p-3 rounded-lg bg-slate-950 text-slate-100 border border-slate-800 font-mono text-xs overflow-x-auto"
          >
            <code>{codeLines.join('\n')}</code>
          </pre>
        );
        codeLines = [];
      }
      continue;
    }

    if (inCodeBlock) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      blocks.push(<div key={key++} className="h-1.5" />);
      continue;
    }

    if (/^#{1,3}\s+/.test(trimmed)) {
      const headingText = trimmed.replace(/^#{1,3}\s+/, '');
      blocks.push(
        <div key={key++} className="font-semibold text-slate-900 dark:text-slate-100 pt-1">
          {renderInline(headingText)}
        </div>
      );
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const itemText = trimmed.replace(/^[-*•]\s+/, '');
      blocks.push(
        <div key={key++} className="flex items-start gap-2 pl-1">
          <span className="text-slate-500 dark:text-slate-400 select-none" aria-hidden="true">
            •
          </span>
          <span className="min-w-0 flex-1">{renderInline(itemText)}</span>
        </div>
      );
      continue;
    }

    blocks.push(<div key={key++}>{renderInline(line)}</div>);
  }

  if (inCodeBlock && codeLines.length > 0) {
    blocks.push(
      <pre
        key={key++}
        className="my-1.5 p-3 rounded-lg bg-slate-950 text-slate-100 border border-slate-800 font-mono text-xs overflow-x-auto"
      >
        <code>{codeLines.join('\n')}</code>
      </pre>
    );
  }

  return <div className="space-y-0.5 text-sm text-slate-900 dark:text-slate-200 leading-relaxed break-words">{blocks}</div>;
}
