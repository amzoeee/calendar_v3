'use client';

import { useState } from 'react';
import { BANNER_PRIMARY } from './bannerButtons';
import ReviewPanel from './ReviewPanel';

export default function ReviewButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={BANNER_PRIMARY}>
        Review
      </button>
      {open && <ReviewPanel onClose={() => setOpen(false)} />}
    </>
  );
}
