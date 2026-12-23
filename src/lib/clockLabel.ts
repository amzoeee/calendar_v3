const suffix = (min: number) => (Math.floor(min / 60) % 24 < 12 ? 'am' : 'pm');

function clockDigits(min: number): string {
  const h = Math.floor(min / 60) % 12 || 12;
  const m = min % 60;
  return m ? `${h}:${String(m).padStart(2, '0')}` : `${h}`;
}

/** Minutes past midnight as "2:30pm" or "9am". */
export function clockLabel(min: number): string {
  return clockDigits(min) + suffix(min);
}

/** "9:30 – 11am", or "11:30am – 1pm" when the two ends differ. */
export function clockRangeLabel(startMin: number, endMin: number): string {
  // Midnight at the end of a day is the next morning.
  const shared = suffix(startMin) === suffix(endMin) && endMin < 1440;
  const start = shared ? clockDigits(startMin) : clockLabel(startMin);
  return `${start} – ${clockLabel(endMin)}`;
}
