'use client';

import { useImportActions } from '../useImportActions';
import { BANNER_GHOST, BANNER_OUTLINE } from './bannerButtons';

/** Approve all / Discard for the pending banner. */
export default function ImportActions() {
  const { approve, discard, busy } = useImportActions();
  return (
    <>
      <button type="button" onClick={approve} disabled={busy} className={BANNER_OUTLINE}>
        Approve all
      </button>
      <button type="button" onClick={discard} disabled={busy} className={BANNER_GHOST}>
        Discard
      </button>
    </>
  );
}
