/** Minutes covered by at least one span, overlaps counted once. */
export function coveredMinutes(spans: { startMin: number; endMin: number }[]): number {
  let covered = 0;
  let reach = -Infinity;
  for (const s of [...spans].sort((a, b) => a.startMin - b.startMin)) {
    covered += Math.max(0, s.endMin - Math.max(s.startMin, reach));
    reach = Math.max(reach, s.endMin);
  }
  return covered;
}
