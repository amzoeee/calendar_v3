import { getSession, SIGNED_OUT_PATH } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { isAdmin } from '@/lib/admin';
import { getBuildInfo } from '@/lib/version';
import SettingsClient from './SettingsClient';
import { getWeekStart } from '@/lib/server-week';
import { getSubtagDisplay } from '@/lib/server-tags';
import { getLinksForUser } from '@/lib/discord-link';
import { listMcpTokens } from '@/lib/mcp-tokens';
import { getTags } from '@/features/tags/server/queries';

export default async function SettingsPage() {
  const session = await getSession();
  if (!session) {
    redirect(SIGNED_OUT_PATH);
  }

  // Fetch all tags for user
  const dbTags = await getTags(session.userId);

  return (
    <SettingsClient
      username={session.username}
      isAdmin={isAdmin(session.username)}
      initialTags={dbTags}
      buildInfo={getBuildInfo()}
      weekStart={await getWeekStart()}
      subtagDisplay={await getSubtagDisplay()}
      discordLinks={await getLinksForUser(session.userId)}
      mcpTokens={await listMcpTokens(session.userId)}
    />
  );
}
