import { describe, expect, it } from 'vitest';
import { resultSections } from './resultRows';

const event = (id: number, startDatetime: string) => ({
  id,
  title: 'Gym',
  description: null,
  startDatetime,
  endDatetime: startDatetime,
  tag: null,
});

describe('resultSections', () => {
  it('puts tags first, then events by month, numbering rows across sections', () => {
    const sections = resultSections({
      tags: [{ name: 'exercise', color: '#111111', count: 2 }],
      events: [event(3, '2026-12-05 10:00:00'), event(2, '2026-12-01 10:00:00'), event(1, '2025-12-20 10:00:00')],
      hasMore: false,
    });
    expect(sections.map((s) => [s.label, s.from, s.rows.length])).toEqual([
      ['Tags', 0, 1],
      ['December 2026', 1, 2],
      ['December 2025', 3, 1],
    ]);
  });
});
