import { redirect } from 'next/navigation';
import HomePage from '@/features/home/HomePage';
import { getSession } from '@/lib/auth';
import { todayForViewer } from '@/lib/server-timezone';

export default async function IndexPage() {
  if (await getSession()) redirect(`/calendar/${await todayForViewer()}`);
  return <HomePage />;
}
