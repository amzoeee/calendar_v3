'use client';

import { use, useActionState } from 'react';
import { loginAction } from '@/features/auth/server/actions';
import Link from 'next/link';

export default function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = use(searchParams);
  const nextQuery = next ? `?next=${encodeURIComponent(next)}` : '';
  const [state, formAction, isPending] = useActionState(loginAction, null);

  return (
    <div className="flex min-h-screen flex-col justify-center px-6 py-12 lg:px-8 bg-background">
      <div className="sm:mx-auto sm:w-full sm:max-w-sm">
        <h2 className="mt-10 text-center text-3xl font-semibold tracking-tight text-foreground">
          Sign in to trackurtime
        </h2>
      </div>

      <div className="mt-10 sm:mx-auto sm:w-full sm:max-w-sm">
        <form action={formAction} className="space-y-6">
          {next && <input type="hidden" name="next" value={next} />}
          {state?.error && (
            <div className="rounded-lg bg-destructive/10 p-4 border border-destructive/40">
              <p className="text-sm text-destructive">{state.error}</p>
            </div>
          )}

          <div>
            <label htmlFor="username" className="block text-sm font-medium text-foreground">
              Username
            </label>
            <div className="mt-2">
              <input
                id="username"
                name="username"
                type="text"
                required
                className="block w-full rounded-lg bg-secondary border border-border px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent sm:text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="password" className="block text-sm font-medium text-foreground">
              Password
            </label>
            <div className="mt-2">
              <input
                id="password"
                name="password"
                type="password"
                required
                className="block w-full rounded-lg bg-secondary border border-border px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent sm:text-sm"
              />
            </div>
          </div>

          <div>
            <button
              type="submit"
              disabled={isPending}
              className="flex w-full justify-center rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground shadow-sm hover:brightness-110 cursor-pointer focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50 transition"
            >
              {isPending ? 'Signing in...' : 'Sign in'}
            </button>
          </div>
        </form>

        <p className="mt-10 text-center text-sm text-muted-foreground">
          Don't have an account?{' '}
          <Link href={`/register${nextQuery}`} className="font-semibold text-primary hover:text-foreground">
            Register here
          </Link>
        </p>
        <p className="mt-2 text-center text-sm text-muted-foreground">
          Forgot your password? Reach out to <span className="font-semibold text-foreground">zweezwee</span> on Discord.
        </p>
      </div>
    </div>
  );
}
