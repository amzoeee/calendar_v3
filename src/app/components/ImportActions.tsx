'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useUndo } from '@/app/components/UndoToast';
import { BANNER_GHOST, BANNER_OUTLINE } from './bannerButtons';
import {
  approveAllPendingAction,
  discardAllPendingAction,
  restoreDiscardedImportAction,
  unapproveImportAction,
} from '@/features/import/server/actions';

const plural = (n: number) => `${n} event${n === 1 ? '' : 's'}`;

/** Approve all / Discard for the pending banner, each with Undo. */
export default function ImportActions() {
  const router = useRouter();
  const { raiseUndo } = useUndo();
  const [busy, startTransition] = useTransition();

  const approve = () =>
    startTransition(async () => {
      const snapshot = await approveAllPendingAction();
      router.refresh();
      raiseUndo({
        message: `Approved ${plural(snapshot.ids.length + snapshot.absorbed.length)}`,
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
        message: `Discarded ${plural(snapshot.rows.length)}`,
        undo: async () => {
          await restoreDiscardedImportAction(snapshot);
          router.refresh();
        },
      });
    });

  return (
    <>
      <button
        type="button"
        onClick={approve}
        disabled={busy}
        className={BANNER_OUTLINE}
      >
        Approve all
      </button>

      <button
        type="button"
        onClick={discard}
        disabled={busy}
        className={BANNER_GHOST}
      >
        Discard
      </button>
    </>
  );
}
