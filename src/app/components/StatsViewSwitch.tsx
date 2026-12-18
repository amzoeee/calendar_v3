import Link from 'next/link';
import { ChartColumn, ChartScatter } from 'lucide-react';

interface StatsViewSwitchProps {
  active: 'range' | 'lifetime';
  rangeHref: string;
}

const LIFETIME_HREF = '/stats/lifetime';

/**
 * Mobile-only link between the Range and Lifetime stats views. Desktop reaches
 * both from the sidebar.
 */
export default function StatsViewSwitch({ active, rangeHref }: StatsViewSwitchProps) {
  return (
    <Link
      href={active === 'range' ? LIFETIME_HREF : rangeHref}
      aria-label={active === 'range' ? 'Lifetime view' : 'Range view'}
      className="md:hidden p-2 rounded-lg bg-secondary hover:bg-muted text-foreground transition"
    >
      {active === 'range' ? <ChartScatter className="h-4 w-4" /> : <ChartColumn className="h-4 w-4" />}
    </Link>
  );
}
