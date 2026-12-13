// Only same-site paths: `//host` and `/\host` are protocol-relative to browsers.
export function safeNextPath(next: unknown): string | null {
  if (typeof next !== 'string' || !next.startsWith('/')) return null;
  if (next.startsWith('//') || next.startsWith('/\\')) return null;
  return next;
}
