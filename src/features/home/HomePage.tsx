import DiscordPreview from './DiscordPreview';
import FeatureSection from './FeatureSection';
import HomeButton, { AccountButtons } from './HomeButton';
import LifetimePreview from './LifetimePreview';
import StatsPreview from './StatsPreview';
import WeekPreview from './WeekPreview';

// Asks for Send Messages and Read Message History, as bot/README.md describes.
const DISCORD_BOT_URL =
  'https://discord.com/oauth2/authorize?client_id=1553838699614314506&permissions=67584&integration_type=0&scope=bot+applications.commands';

const MORE_FEATURES = [
  { title: 'Tasks', text: 'Keep multiple to-do lists, and see what’s due on your calendar.' },
  { title: 'Import and export', text: 'Bring in .ics files from another calendar, or export yours.' },
  { title: 'MCP server', text: 'Connect an AI assistant to log time or ask questions about your calendar.' },
];

export default function HomePage() {
  return (
    <div className="w-full max-w-[1184px] mx-auto px-5 md:px-8 text-[15px] leading-[1.55]">
      <header className="h-18 flex items-center text-lg font-semibold tracking-[-0.01em]">trackurtime</header>

      <main>
        <section className="pt-7 md:pt-12">
          <h1 className="text-[32px] md:text-[42px] leading-[1.15] font-semibold tracking-[-0.02em] text-balance">
            A calendar for what you actually did today!
          </h1>
          <p className="mt-3.5 mb-6.5 text-[17px] text-muted-foreground text-pretty">
            Log your day as you go, tag it with labels, and see where your time went.
          </p>
          <AccountButtons />
          <div className="mt-12">
            <WeekPreview />
          </div>
        </section>

        <FeatureSection
          title="Log on the calendar or from Discord"
          text="You can drag across the calendar to add a log, or post a line in Discord when you finish it. The trackurtime Discord bot will fetch the logs to your calendar with approval."
          action={<HomeButton href={DISCORD_BOT_URL}>Add the Discord bot</HomeButton>}
        >
          <DiscordPreview />
        </FeatureSection>

        <FeatureSection
          title="See where the week went"
          text="The Stats page gives insights on how you spent your day. Aggregate over week, month, quarter, or year."
        >
          <StatsPreview />
        </FeatureSection>

        <FeatureSection
          title="Look back over everything"
          text="The Lifetime stats page shows your whole history. Pick an event or a tag to see how often it happens, how long it usually takes, and more information."
        >
          <LifetimePreview />
        </FeatureSection>

        <section className="mt-15 md:mt-22 pt-10 border-t border-border grid grid-cols-[repeat(auto-fit,minmax(270px,1fr))] gap-x-14 gap-y-7.5">
          {MORE_FEATURES.map(({ title, text }) => (
            <div key={title}>
              <h3 className="font-semibold">{title}</h3>
              <p className="mt-1 text-muted-foreground text-pretty">{text}</p>
            </div>
          ))}
        </section>
      </main>

      <footer className="mt-15 md:mt-22 pt-7 pb-10 border-t border-border flex flex-wrap items-center justify-between gap-4">
        <p className="text-[17px] font-semibold tracking-[-0.01em]">See where your time goes</p>
        <AccountButtons />
      </footer>
    </div>
  );
}
