import { Check } from 'lucide-react';

/** The box of a checkbox. The control around it holds the state. */
export default function CheckMark({ on, className = '' }: { on: boolean; className?: string }) {
  return (
    <span
      className={`shrink-0 w-4 h-4 rounded grid place-items-center border-[1.5px] ${
        on ? 'bg-primary border-primary text-primary-foreground' : 'border-muted-foreground/50'
      } ${className}`}
    >
      {on && <Check className="h-3 w-3" strokeWidth={3.5} />}
    </span>
  );
}
