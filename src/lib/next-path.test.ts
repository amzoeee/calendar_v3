import { describe, expect, it } from 'vitest';
import { safeNextPath } from './next-path';

describe('safeNextPath', () => {
  it('keeps same-site paths with a query', () => {
    expect(safeNextPath('/settings?code=ABCD2345')).toBe('/settings?code=ABCD2345');
  });

  it('rejects other hosts and non-strings', () => {
    expect(safeNextPath('https://evil.example')).toBeNull();
    expect(safeNextPath('//evil.example')).toBeNull();
    expect(safeNextPath('/\\evil.example')).toBeNull();
    expect(safeNextPath('settings')).toBeNull();
    expect(safeNextPath(null)).toBeNull();
  });
});
