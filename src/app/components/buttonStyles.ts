// The look of every button in the app. Change one here, not where it's used.

const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const BASE = `transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS}`;

const LOOKS = {
  /** The main action. One per dialog or bar. */
  primary: 'font-semibold bg-primary text-primary-foreground hover:brightness-110',
  secondary: 'font-medium bg-secondary border border-border text-foreground hover:bg-muted active:bg-muted',
  /** Cancel, Clear and anything that should stay out of the way. */
  quiet: 'font-medium text-muted-foreground hover:bg-muted hover:text-foreground active:bg-muted',
  /** Confirms a deletion. */
  danger: 'font-semibold bg-destructive text-destructive-foreground hover:brightness-110',
  /** Starts a deletion. */
  quietDanger: 'font-medium text-destructive hover:bg-muted active:bg-muted',
};

const SIZES = {
  /** Bars and panels. */
  sm: 'h-8 px-3 text-[13px]',
  /** Pages and dialogs; as tall as the fields beside it. */
  md: 'h-9 px-3.5 text-sm',
  /** Phone sheets and the home page. */
  lg: 'h-11 px-5 text-[15px]',
};

export function button(look: keyof typeof LOOKS, size: keyof typeof SIZES = 'md') {
  return `inline-flex items-center justify-center gap-1.5 rounded-lg whitespace-nowrap ${BASE} ${SIZES[size]} ${LOOKS[look]}`;
}

const ICON_SIZES = { sm: 'h-7 w-7', md: 'h-9 w-9', phone: 'h-10 w-9.5' };
const ICON_TONES = {
  quiet: 'text-muted-foreground hover:text-foreground',
  /** In page headers. */
  strong: 'text-foreground',
};

export function iconButton(size: keyof typeof ICON_SIZES = 'md', tone: keyof typeof ICON_TONES = 'quiet') {
  return `shrink-0 grid place-items-center rounded-lg hover:bg-muted active:bg-muted ${BASE} ${ICON_SIZES[size]} ${ICON_TONES[tone]}`;
}

/** An icon inside a field, row or toast, where a box around it would be too much. */
export const BARE_ICON = `shrink-0 rounded text-muted-foreground hover:text-foreground ${BASE}`;

const CHIP = `h-8 md:h-7 px-2.5 inline-flex items-center gap-1.5 rounded-full border text-[13px] md:text-xs font-medium whitespace-nowrap ${BASE}`;
const CHIP_ON = {
  accent: 'bg-primary/15 border-primary text-foreground',
  warning: 'bg-warning/15 border-warning/40 text-warning',
};

/** A filter or option that's on or off. */
export function chip(on: boolean, tone: keyof typeof CHIP_ON = 'accent') {
  return `${CHIP} ${on ? CHIP_ON[tone] : 'bg-card border-border text-muted-foreground hover:text-foreground'}`;
}

/** Chips that all start on: turning one off fades it. */
export function fadingChip(on: boolean) {
  return `${CHIP} bg-card border-border text-foreground ${on ? 'hover:bg-secondary' : 'opacity-40 line-through'}`;
}

/** The frame of a switch between views, and one choice in it. */
export const SEGMENTS = 'shrink-0 h-9 flex items-center gap-0.5 p-0.5 rounded-lg bg-card border border-border';
export function segment(on: boolean) {
  return `h-full inline-flex items-center justify-center rounded-md font-medium whitespace-nowrap ${BASE} ${
    on ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground'
  }`;
}

/** A page, category or list to go to. */
export function navItem(active: boolean) {
  return `rounded-lg font-medium ${BASE} ${
    active ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground'
  }`;
}

/** A row in a menu, spaced like the options in Select. */
export const MENU_ITEM = `w-full flex items-center gap-2 px-2.5 py-2 md:py-1.5 rounded text-left text-sm md:text-[13px] hover:bg-secondary active:bg-secondary ${BASE}`;

const ROUND = `h-13 w-13 md:h-14 md:w-14 grid place-items-center rounded-full shadow-xl shadow-black/40 ${BASE}`;
/** Floating in a page's bottom corner. */
export const ROUND_PRIMARY = `${ROUND} bg-primary text-primary-foreground hover:brightness-110`;
export const ROUND_SECONDARY = `${ROUND} bg-secondary border border-ring/60 text-[13px] font-semibold hover:bg-muted active:bg-muted`;

/** An action or link written as text. */
export const TEXT_LINK = `rounded font-semibold text-primary underline-offset-2 hover:underline ${BASE}`;
