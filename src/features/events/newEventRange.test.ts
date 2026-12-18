import { describe, expect, it } from 'vitest';
import { newEventRange } from './newEventRange';

describe('newEventRange', () => {
  it('starts at 9am on days other than today', () => {
    expect(newEventRange(false, 14 * 60 + 40)).toEqual({ startMin: 540, endMin: 600 });
  });

  it('starts now on today, snapped down to the quarter hour', () => {
    expect(newEventRange(true, 14 * 60 + 40)).toEqual({ startMin: 870, endMin: 930 });
  });

  it('stays inside the day late at night', () => {
    expect(newEventRange(true, 23 * 60 + 50)).toEqual({ startMin: 1380, endMin: 1440 });
  });
});
