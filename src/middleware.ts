import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { dateStrInTimeZone, SERVER_TIMEZONE } from '@/lib/timezone';

export function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;

  // Define public and protected paths
  const isPublicPath = path === '/login' || path === '/register';
  const isProtectedPath =
    path.startsWith('/calendar') ||
    path.startsWith('/weekly') ||
    path.startsWith('/stats') ||
    path.startsWith('/settings') ||
    path.startsWith('/admin');

  const sessionCookie = request.cookies.get('calendar_session');
  // Mirrored from the browser by <TimezoneSync>; absent on a user's very
  // first request, in which case we fall back to the server's own timezone.
  const viewerTimeZone = request.cookies.get('tz')?.value || SERVER_TIMEZONE;
  const today = () => dateStrInTimeZone(viewerTimeZone, 0);

  // Redirect root / to today's daily view
  if (path === '/') {
    if (sessionCookie) {
      return NextResponse.redirect(new URL(`/calendar/${today()}`, request.url));
    } else {
      return NextResponse.redirect(new URL('/login', request.url));
    }
  }

  // If session cookie exists and user is on a public page, redirect to today's daily view
  if (isPublicPath && sessionCookie) {
    return NextResponse.redirect(new URL(`/calendar/${today()}`, request.url));
  }

  // If no session cookie exists and user is on a protected page, redirect to login
  if (isProtectedPath && !sessionCookie) {
    const login = new URL('/login', request.url);
    login.searchParams.set('next', path + request.nextUrl.search);
    return NextResponse.redirect(login);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/', '/login', '/register', '/calendar/:path*', '/weekly/:path*', '/stats/:path*', '/settings/:path*', '/admin/:path*'],
};
