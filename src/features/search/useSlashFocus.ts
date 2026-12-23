import { useEffect, type RefObject } from 'react';
import { isInsideModal } from '@/app/components/ConfirmDialog';

/** "/" jumps to the search box, as in Gmail and GitHub. */
export function useSlashFocus(input: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const target = e.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable], [data-select]') || isInsideModal(target)) return;
      e.preventDefault();
      input.current?.focus();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [input]);
}
