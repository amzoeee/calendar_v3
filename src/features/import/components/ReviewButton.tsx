'use client';

import { useState } from 'react';
import { button } from '@/app/components/buttonStyles';
import ReviewPanel from './ReviewPanel';

export default function ReviewButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={button('primary', 'sm')}>
        Review
      </button>
      {open && <ReviewPanel onClose={() => setOpen(false)} />}
    </>
  );
}
