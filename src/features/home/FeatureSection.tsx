import type { ReactNode } from 'react';

export default function FeatureSection({ title, text, action, children }: {
  title: string;
  text: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="mt-15 md:mt-22 flex flex-wrap gap-x-18 gap-y-7">
      <div className="flex-[1_1_280px]">
        <h2 className="text-[22px] leading-[1.3] font-semibold tracking-[-0.015em] text-balance">{title}</h2>
        <p className="mt-2.5 text-muted-foreground text-pretty">{text}</p>
        {action && <div className="mt-[18px]">{action}</div>}
      </div>
      <div className="min-w-0 flex-[2.4_1_280px] md:flex-[2.4_1_480px]">{children}</div>
    </section>
  );
}
