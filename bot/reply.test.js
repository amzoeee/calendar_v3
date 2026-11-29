import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const { boundaryText, capWarning, stageText } = createRequire(import.meta.url)('./reply.js');

describe('stageText', () => {
  it('sends a timed marker along with the lines', () => {
    expect(stageText('--- 10am', ['11am sleep'])).toBe('--- 10am\n11am sleep');
  });

  it('leaves a plain marker out', () => {
    expect(stageText('---', ['11am sleep'])).toBe('11am sleep');
    expect(stageText(null, ['11am sleep'])).toBe('11am sleep');
  });
});

describe('boundaryText', () => {
  it('names the start time of a timed marker', () => {
    expect(boundaryText('---10am', 5)).toBe('since the last `---`, starting at 10am');
    expect(boundaryText('---', 5)).toBe('since the last `---`');
    expect(boundaryText(null, 5)).toBe('from the last 5 messages');
  });
});

describe('capWarning', () => {
  it('says nothing once a marker is found', () => {
    expect(capWarning(true, true, 100, true)).toBe('');
  });

  it('warns about the cap only when the scan hit it', () => {
    expect(capWarning(false, true, 5000)).toContain('5000-message lookback limit');
    expect(capWarning(false, false, 300)).toBe('');
  });

  it('says a stopped scan was cancelled manually', () => {
    expect(capWarning(false, false, 2000, true)).toContain('cancelled manually after 2000 messages');
  });
});
