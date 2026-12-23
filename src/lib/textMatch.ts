export interface TextMatch {
  before: string;
  match: string;
  after: string;
}

/** `text` split around the first place it contains `query`, ignoring case. */
export function findMatch(text: string, query: string): TextMatch | null {
  const i = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (i < 0) return null;
  const end = i + query.length;
  return { before: text.slice(0, i), match: text.slice(i, end), after: text.slice(end) };
}

const CONTEXT = 24;

/** `findMatch` for long text: one line, starting shortly before the match. */
export function findSnippet(text: string, query: string): TextMatch | null {
  const m = findMatch(text.replace(/\s+/g, ' ').trim(), query);
  if (!m || m.before.length <= CONTEXT) return m;
  return { ...m, before: `…${m.before.slice(-CONTEXT).replace(/^\S*\s/, '')}` };
}
