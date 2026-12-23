import { describe, expect, it } from 'vitest';
import { changeWhen, isOvernight } from './whenFields';

const day = { startDate: '2026-12-31', startTime: '22:00', endDate: '2026-12-31', endTime: '23:00' };
const night = { ...day, endDate: '2027-01-01', endTime: '07:00' };

describe('changeWhen', () => {
  it('ends the next day when the end is before the start, and back again', () => {
    const late = changeWhen(day, false, 'endTime', '01:00');
    expect(late).toMatchObject({ overnight: true, fields: { endDate: '2027-01-01' } });
    expect(changeWhen(late.fields, late.overnight, 'endTime', '23:30')).toMatchObject({
      overnight: false,
      fields: { endDate: '2026-12-31', endTime: '23:30' },
    });
  });

  it('moves the end date along with the start date', () => {
    expect(changeWhen(night, true, 'startDate', '2026-12-10').fields.endDate).toBe('2026-12-11');
  });

  it('leaves the end date of a longer event alone', () => {
    const long = { ...day, startTime: '13:00', endDate: '2027-01-01', endTime: '14:00' };
    expect(isOvernight(long)).toBe(false);
    expect(changeWhen(long, false, 'endTime', '15:00').fields.endDate).toBe('2027-01-01');
  });

  it('waits for both times before deciding', () => {
    expect(changeWhen({ ...day, startTime: '' }, false, 'endTime', '01:00').fields.endDate).toBe('2026-12-31');
  });
});
