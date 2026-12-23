import type { TextMatch } from '@/lib/textMatch';

/** Text with the part a search matched picked out. */
export default function Highlight({ match }: { match: TextMatch }) {
  return (
    <>
      {match.before}
      <mark className="bg-primary/25 text-foreground rounded-[3px]">{match.match}</mark>
      {match.after}
    </>
  );
}
