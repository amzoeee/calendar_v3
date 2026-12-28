'use client';

import { useRef } from 'react';
import type { McpTokenView } from '@/lib/mcp-tokens';
import type { SubtagDisplay } from '@/lib/tags';
import type { BuildInfo } from '@/lib/version';
import type { WeekStart } from '@/lib/week';
import PhoneSettingsHeader from './PhoneSettingsHeader';
import CategoryNav, { type SettingsCategory } from './CategoryNav';
import { Section } from './controls';
import AccountSection from './sections/AccountSection';
import CalendarSection from './sections/CalendarSection';
import DiscordBot, { type DiscordLinkView } from './sections/DiscordBot';
import ImportExportSection from './sections/ImportExportSection';
import McpTokens from './sections/McpTokens';
import TagsSection from './sections/TagsSection';
import type { SettingsTag } from './types';

// In page order. Each id matches its Section below.
const CATEGORIES: SettingsCategory[] = [
  { id: 'calendar', label: 'Calendar' },
  { id: 'tags', label: 'Tags' },
  { id: 'import-export', label: 'Import and export' },
  { id: 'connections', label: 'Connections' },
  { id: 'account', label: 'Account' },
];

interface SettingsClientProps {
  username: string;
  isAdmin: boolean;
  initialTags: SettingsTag[];
  buildInfo: BuildInfo;
  weekStart: WeekStart;
  subtagDisplay: SubtagDisplay;
  discordLinks: DiscordLinkView[];
  mcpTokens: McpTokenView[];
}

export default function SettingsClient({
  username,
  isAdmin,
  initialTags,
  buildInfo,
  weekStart,
  subtagDisplay,
  discordLinks,
  mcpTokens,
}: SettingsClientProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <PhoneSettingsHeader />
      <header className="hidden lg:flex h-16 shrink-0 items-center px-9 border-b border-border">
        <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
      </header>
      {/* Scrolls here, not in <main>, so phones draw our scrollbar rather than the root one. */}
      <div ref={scrollerRef} className="flex-1 min-h-0 overflow-y-auto">
        <div className="px-4 md:px-6 pb-10 lg:p-9 lg:flex lg:gap-14">
          <CategoryNav categories={CATEGORIES} scrollerRef={scrollerRef} />
          <div className="flex-1 min-w-0 max-w-180 pt-6 lg:pt-0 space-y-10">
            <CalendarSection weekStart={weekStart} subtagDisplay={subtagDisplay} />
            <TagsSection initialTags={initialTags} />
            <ImportExportSection tags={initialTags} />
            <Section id="connections" title="Connections">
              <DiscordBot links={discordLinks} />
              <McpTokens tokens={mcpTokens} />
            </Section>
            <AccountSection username={username} isAdmin={isAdmin} buildInfo={buildInfo} />
          </div>
        </div>
      </div>
    </div>
  );
}
