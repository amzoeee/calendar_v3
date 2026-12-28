import { useEffect, useRef, type RefObject } from 'react';
import { isInsideModal } from '@/app/components/ConfirmDialog';

/** "/" starts a search, as in Gmail and GitHub. Only while `control` is on screen. */
export function useSlashKey(control: RefObject<HTMLElement | null>, onSlash: () => void) {
  const latest = useRef(onSlash);
  useEffect(() => {
    latest.current = onSlash;
  });
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const target = e.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable], [data-select]') || isInsideModal(target)) return;
      if (!control.current?.getClientRects().length) return;
      e.preventDefault();
      latest.current();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [control]);
}
