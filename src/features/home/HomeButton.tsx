import type { ReactNode } from 'react';
import Link from 'next/link';

const STYLES = {
  primary: 'bg-primary text-primary-foreground font-semibold hover:brightness-105',
  secondary: 'bg-secondary border border-border font-medium hover:bg-muted',
};

export default function HomeButton({ href, variant = 'secondary', children }: {
  href: string;
  variant?: keyof typeof STYLES;
  children: ReactNode;
}) {
  const external = href.startsWith('https://');
  return (
    <Link
      href={href}
      {...(external && { target: '_blank', rel: 'noopener' })}
      className={`h-11 inline-flex items-center px-5 rounded-[10px] transition focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-primary ${STYLES[variant]}`}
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
