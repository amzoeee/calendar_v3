import { describe, expect, it } from 'vitest';
import { clockLabel, clockRangeLabel } from './clockLabel';

describe('clockLabel', () => {
  it.each([
    [0, '12am'],
    [545, '9:05am'],
    [720, '12pm'],
    [870, '2:30pm'],
    [1440, '12am'],
  ])('%i is %s', (min, label) => expect(clockLabel(min)).toBe(label));
});

describe('clockRangeLabel', () => {
  it('says am or pm once when both ends share it', () => {
    expect(clockRangeLabel(570, 660)).toBe('9:30 – 11am');
  });

  it('says both when they differ, including at midnight', () => {
    expect(clockRangeLabel(690, 840)).toBe('11:30am – 2pm');
    expect(clockRangeLabel(1380, 1440)).toBe('11pm – 12am');
    expect(clockRangeLabel(540, 1440)).toBe('9am – 12am');
  });
});
