import { extractSymbolsForFile } from './orchestration';
import type { MemoryItem } from './types';

export interface RankedSearchHit {
  path: string;
  score: number;
  matchedSymbols: string[];
  snippets: Array<{
    startLine: number;
    endLine: number;
    excerpt: string;
  }>;
}

export interface MentionCandidate {
  kind: 'file' | 'symbol' | 'memory';
  insertText: string;
  label: string;
  detail: string;
}

/**
 * Splits camelCase, PascalCase, snake_case, kebab-case, and paths into normalized search tokens.
 */
export function tokenizeIdentifierQuery(text: string): string[] {
  const expanded = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-./\\:()[\]{}'"`]+/g, ' ')
    .toLowerCase();
  const stop = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was', 'not', 'can']);
  const tokens: string[] = [];
  for (const part of expanded.split(/\s+/)) {
    const t = part.trim();
    if (t.length >= 2 && !stop.has(t) && !tokens.includes(t)) {
      tokens.push(t);
    }
  }
  return tokens;
}

/**
 * Deterministic BM25-inspired + identifier/symbol-weighted code search across project files.
 * Returns ranked files, matching symbols, and line-numbered excerpts for agent tools and @-context retrieval.
 */
export function searchCodebaseRanked(
  files: Array<{ path: string; content: string }>,
  query: string,
  topK = 8
): RankedSearchHit[] {
  const queryTokens = tokenizeIdentifierQuery(query);
  if (queryTokens.length === 0 || files.length === 0) return [];

  const docs = files.map((f) => {
    const lines = f.content.split(/\r?\n/);
    const symbols = extractSymbolsForFile(f.path, f.content, 30);
    const pathTokens = tokenizeIdentifierQuery(f.path);
    const symbolTokens = tokenizeIdentifierQuery(symbols.join(' '));
    const bodyTokens = tokenizeIdentifierQuery(f.content.slice(0, 60_000));
    const tf = new Map<string, number>();
    for (const tok of bodyTokens) {
      tf.set(tok, (tf.get(tok) ?? 0) + 1);
    }
    return {
      path: f.path,
      lines,
      symbols,
      pathTokens,
      symbolTokens,
      docLen: Math.max(1, bodyTokens.length),
      tf,
    };
  });

  const avgDocLen = docs.reduce((s, d) => s + d.docLen, 0) / Math.max(1, docs.length);
  const df = new Map<string, number>();
  for (const q of queryTokens) {
    let count = 0;
    for (const d of docs) {
      if ((d.tf.get(q) ?? 0) > 0 || d.pathTokens.includes(q) || d.symbolTokens.includes(q)) {
        count += 1;
      }
    }
    df.set(q, count);
  }

  const k1 = 1.4;
  const b = 0.65;
  const scored: RankedSearchHit[] = [];

  for (const doc of docs) {
    let score = 0;
    for (const q of queryTokens) {
      const nq = df.get(q) ?? 0;
      const idf = Math.log(1 + (docs.length - nq + 0.5) / (nq + 0.5));
      const freq = doc.tf.get(q) ?? 0;
      if (freq > 0) {
        const bm25 = (freq * (k1 + 1)) / (freq + k1 * (1 - b + (b * doc.docLen) / avgDocLen));
        score += idf * bm25;
      }
      if (doc.pathTokens.some((pt) => pt === q || pt.includes(q))) {
        score += idf * 2.5;
      }
      if (doc.symbolTokens.some((st) => st === q || st.includes(q))) {
        score += idf * 3.0;
      }
    }

    if (score <= 0) continue;

    const matchedSymbols = doc.symbols.filter((sym) => {
      const st = tokenizeIdentifierQuery(sym);
      return queryTokens.some((q) => st.some((s) => s.includes(q) || q.includes(s)));
    });

    // Pick best matching lines for tight snippets
    const lineScores: Array<{ idx: number; hits: number }> = [];
    for (let i = 0; i < doc.lines.length; i++) {
      const low = doc.lines[i].toLowerCase();
      let hits = 0;
      for (const q of queryTokens) {
        if (low.includes(q)) hits += 1;
      }
      if (hits > 0) lineScores.push({ idx: i, hits });
    }
    lineScores.sort((a, b2) => b2.hits - a.hits || a.idx - b2.idx);

    const snippets: RankedSearchHit['snippets'] = [];
    const covered = new Set<number>();
    for (const ls of lineScores) {
      if (snippets.length >= 2) break;
      if (covered.has(ls.idx)) continue;
      const start = Math.max(0, ls.idx - 2);
      const end = Math.min(doc.lines.length - 1, ls.idx + 3);
      for (let k = start; k <= end; k++) covered.add(k);
      const excerpt = doc.lines
        .slice(start, end + 1)
        .map((line, offset) => `${start + offset + 1}: ${line}`)
        .join('\n');
      snippets.push({ startLine: start + 1, endLine: end + 1, excerpt });
    }

    if (snippets.length === 0 && doc.lines.length > 0) {
      snippets.push({
        startLine: 1,
        endLine: Math.min(8, doc.lines.length),
        excerpt: doc.lines
          .slice(0, 8)
          .map((line, i) => `${i + 1}: ${line}`)
          .join('\n'),
      });
    }

    scored.push({
      path: doc.path,
      score: Number(score.toFixed(4)),
      matchedSymbols: matchedSymbols.slice(0, 8),
      snippets,
    });
  }

  scored.sort((a, b2) => b2.score - a.score || a.path.localeCompare(b2.path));
  return scored.slice(0, topK);
}

/**
 * Produces ranked @-autocomplete candidates across project files, extracted symbols, and memories.
 */
export function extractMentionCandidates(
  files: Array<{ path: string; content: string }>,
  memories: Array<Pick<MemoryItem, 'id' | 'title' | 'type'>>,
  rawQuery: string,
  limit = 12
): MentionCandidate[] {
  const q = rawQuery.trim().toLowerCase();
  const candidates: Array<MentionCandidate & { rank: number }> = [];

  for (const f of files) {
    const pathLower = f.path.toLowerCase();
    const base = f.path.split('/').pop()?.toLowerCase() ?? pathLower;
    let rank = 0;
    if (!q) rank = 10;
    else if (base.startsWith(q)) rank = 100;
    else if (pathLower.includes(q)) rank = 70;
    if (rank > 0) {
      candidates.push({
        kind: 'file',
        insertText: `@${f.path}`,
        label: f.path,
        detail: 'File',
        rank,
      });
    }

    const syms = extractSymbolsForFile(f.path, f.content, 16);
    for (const sym of syms) {
      const cleanSym = sym.replace(/@L\d+$/, '');
      const symLow = cleanSym.toLowerCase();
      let sRank = 0;
      if (!q) sRank = 5;
      else if (symLow.startsWith(q)) sRank = 90;
      else if (symLow.includes(q)) sRank = 60;
      if (sRank > 0 && /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(cleanSym)) {
        candidates.push({
          kind: 'symbol',
          insertText: `@symbol:${cleanSym}`,
          label: cleanSym,
          detail: f.path,
          rank: sRank,
        });
      }
    }
  }

  for (const m of memories) {
    const titleLow = m.title.toLowerCase();
    let mRank = 0;
    if (!q) mRank = 4;
    else if (titleLow.includes(q)) mRank = 55;
    if (mRank > 0) {
      const safeTitle = m.title.includes(' ') ? `"${m.title}"` : m.title;
      candidates.push({
        kind: 'memory',
        insertText: `@memory:${safeTitle}`,
        label: m.title,
        detail: `Memory (${m.type})`,
        rank: mRank,
      });
    }
  }

  candidates.sort((a, b) => b.rank - a.rank || a.label.localeCompare(b.label));
  const seen = new Set<string>();
  const out: MentionCandidate[] = [];
  for (const c of candidates) {
    if (seen.has(c.insertText)) continue;
    seen.add(c.insertText);
    out.push({ kind: c.kind, insertText: c.insertText, label: c.label, detail: c.detail });
    if (out.length >= limit) break;
  }
  return out;
}
