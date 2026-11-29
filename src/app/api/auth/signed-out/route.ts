import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSession, SESSION_COOKIE } from '@/lib/auth';

// Pages land here on a missing/invalid session. The middleware only checks that the
// cookie exists, so an invalid one must be dropped or /login bounces straight back.
export async function GET() {
  if (!(await getSession())) {
    (await cookies()).delete({ name: SESSION_COOKIE, path: '/' });
  }
  redirect('/login');
}
