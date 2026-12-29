import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useUndo } from '@/app/components/UndoToast';
import {
  approveAllPendingAction,
  discardAllPendingAction,
  restoreDiscardedImportAction,
  unapproveImportAction,
} from './server/actions';

export const pluralEvents = (n: number) => `${n} event${n === 1 ? '' : 's'}`;

/** Approving or discarding everything staged, each with an Undo toast. */
export function useImportActions() {
  const router = useRouter();
  const { raiseUndo } = useUndo();
  const [busy, startTransition] = useTransition();

  const approve = () =>
    startTransition(async () => {
      const snapshot = await approveAllPendingAction();
      router.refresh();
      raiseUndo({
        message: `Approved ${pluralEvents(snapshot.ids.length + snapshot.absorbed.length)}`,
        undo: async () => {
          await unapproveImportAction(snapshot);
          router.refresh();
        },
      });
    });

  const discard = () =>
    startTransition(async () => {
      const snapshot = await discardAllPendingAction();
      router.refresh();
      raiseUndo({
        message: `Discarded ${pluralEvents(snapshot.rows.length)}`,
        undo: async () => {
          await restoreDiscardedImportAction(snapshot);
          router.refresh();
        },
      });
    });

  return { approve, discard, busy };
}
