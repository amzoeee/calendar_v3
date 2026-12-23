'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';

export interface SettingsCategory {
  id: string;
  label: string;
}

/**
 * Jump links to each category, marking the one being read: a column beside the
 * settings on desktop, a row that sticks to the top on phones.
 */
export default function CategoryNav({
  categories,
  scrollerRef,
}: {
  categories: SettingsCategory[];
  scrollerRef: RefObject<HTMLDivElement | null>;
}) {
  const [active, setActive] = useState(categories[0].id);
  const navRef = useRef<HTMLElement>(null);
  // A click wins over the scroll position until the user scrolls themselves:
  // the last categories are too short to reach the top.
  const clicked = useRef(false);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const update = () => {
      if (clicked.current) return;
      const sections = [...scroller.querySelectorAll<HTMLElement>('[data-settings-section]')];
      const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
      const line = scroller.getBoundingClientRect().top + 120;
      const current = atEnd && scroller.scrollTop > 0
        ? sections.at(-1)
        : sections.findLast((s) => s.getBoundingClientRect().top <= line);
      setActive((current ?? sections[0]).id);
    };
    const release = () => {
      clicked.current = false;
    };
    scroller.addEventListener('scroll', update, { passive: true });
    for (const type of ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const) {
      scroller.addEventListener(type, release, { passive: true });
    }
    return () => {
      scroller.removeEventListener('scroll', update);
      for (const type of ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const) {
        scroller.removeEventListener(type, release);
      }
    };
  }, [scrollerRef]);

  // Keep the active chip in view on phones, without moving the page.
  useEffect(() => {
    const nav = navRef.current;
    const chip = nav?.querySelector<HTMLElement>('[aria-current]');
    if (nav && chip) nav.scrollTo({ left: chip.offsetLeft - nav.clientWidth / 2 + chip.offsetWidth / 2 });
  }, [active]);

  const jump = (id: string) => {
    setActive(id);
    clicked.current = true;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(id)?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' });
  };

  return (
    <nav
      ref={navRef}
      aria-label="Settings categories"
      className="sticky top-0 z-10 -mx-4 px-4 py-2 flex gap-1 overflow-x-auto [&::-webkit-scrollbar]:hidden bg-background border-b border-border lg:border-0 lg:top-9 lg:mx-0 lg:p-0 lg:w-46 lg:shrink-0 lg:self-start lg:flex-col lg:gap-0.5 lg:overflow-visible"
    >
      {categories.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          onClick={() => jump(id)}
          aria-current={active === id ? 'true' : undefined}
          className={`shrink-0 h-9.5 px-3 rounded-lg text-left text-sm lg:text-[15px] font-medium transition cursor-pointer ${
            active === id
              ? 'bg-secondary text-foreground'
              : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground'
          }`}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}
