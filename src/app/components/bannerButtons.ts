// Button styles for the pending-import banner.
const BASE =
  'h-8 px-3 flex items-center gap-1.5 rounded-md text-[13px] whitespace-nowrap transition cursor-pointer disabled:opacity-50';

export const BANNER_PRIMARY = `${BASE} font-semibold bg-primary text-primary-foreground hover:brightness-110`;
export const BANNER_OUTLINE = `${BASE} font-medium border border-border text-foreground hover:bg-secondary`;
export const BANNER_GHOST = `${BASE} font-medium text-muted-foreground hover:text-foreground hover:bg-secondary`;
