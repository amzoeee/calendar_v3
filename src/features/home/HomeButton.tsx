import { button } from '@/app/components/buttonStyles';
import type { ReactNode } from 'react';
import Link from 'next/link';

export default function HomeButton({ href, variant = 'secondary', children }: {
  href: string;
  variant?: 'primary' | 'secondary';
  children: ReactNode;
}) {
  const external = href.startsWith('https://');
  return (
    <Link
      href={href}
      {...(external && { target: '_blank', rel: 'noopener' })}
      className={button(variant, 'lg')}
    >
      {children}
    </Link>
  );
}

export function AccountButtons() {
  return (
    <div className="flex flex-wrap gap-3">
      <HomeButton href="/register" variant="primary">Create an account</HomeButton>
      <HomeButton href="/login">Sign in</HomeButton>
    </div>
  );
}
