import { describe, expect, it } from 'vitest';
import { summarizeDay } from './summarizeDay';

const c = '#000000';

describe('summarizeDay', () => {
  it('counts overlapping time once', () => {
    const r = summarizeDay(
      [
        { startMin: 60, endMin: 180, color: c },
        { startMin: 120, endMin: 240, color: c },
      ],
      600,
    );
    expect(r.loggedMin).toBe(180);
    expect(r.lastEndMin).toBe(240);
  });

  it('clips spans to now and drops ones that have not started', () => {
    const r = summarizeDay(
      [
        { startMin: 500, endMin: 700, color: c },
        { startMin: 800, endMin: 900, color: c },
      ],
      600,
    );
    expect(r.spans).toEqual([{ startMin: 500, endMin: 600, color: c }]);
    expect(r.loggedMin).toBe(100);
    expect(r.lastEndMin).toBe(600);
  });

  it('reports nothing logged on an empty day', () => {
    expect(summarizeDay([], 600)).toEqual({ spans: [], loggedMin: 0, lastEndMin: null });
  });
});
