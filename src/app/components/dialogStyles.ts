// Shared look for dialogs: change a title or button here, not per dialog.
export const DIALOG_TITLE = 'text-[17px] font-semibold tracking-tight text-foreground';
const BUTTON =
  'h-9.5 px-4 rounded-lg text-sm transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-ring';
export const DIALOG_QUIET = `${BUTTON} font-medium text-muted-foreground hover:bg-secondary hover:text-foreground`;
export const DIALOG_PRIMARY = `${BUTTON} font-semibold bg-primary text-primary-foreground hover:brightness-110`;
export const DIALOG_DANGER = `${BUTTON} font-semibold bg-destructive text-destructive-foreground hover:brightness-110`;
