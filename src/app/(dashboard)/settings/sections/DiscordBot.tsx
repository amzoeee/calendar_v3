'use client';

import { button } from '@/app/components/buttonStyles';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Select from '@/app/components/Select';
import { linkDiscordAction, setDiscordLinkTimeZoneAction, unlinkDiscordAction } from '@/features/import/server/actions';
import { getBrowserTimeZone, DEFAULT_TIMEZONE, timeZoneOptions } from '@/lib/timezone';
import { ConnectionRow, ErrorText, FIELD, Field, FieldRow, Group, ResultBanner, SELECT } from '../controls';

export interface DiscordLinkView {
  discordUserId: string;
  discordUsername: string | null;
  timeZone: string | null;
}

export default function DiscordBot({ links }: { links: DiscordLinkView[] }) {
  const router = useRouter();
  // `/link` in Discord opens this page with `?code=`, which links right away;
  // the banner names the account, so a link from someone else is easy to spot.
  const codeParam = useSearchParams().get('code');
  const [linkCode, setLinkCode] = useState('');
  const groupRef = useRef<HTMLDivElement>(null);
  const [linkError, setLinkError] = useState('');
  const [linked, setLinked] = useState<{ username: string; timeZone: string } | null>(null);
  const [isLinking, setIsLinking] = useState(false);

  const linkWithCode = async (code: string): Promise<boolean> => {
    setLinkError('');
    setLinked(null);
    setIsLinking(true);
    // The browser is the only place that knows the user's zone; Discord
    // exposes none, so the link carries it from here.
    const timeZone = getBrowserTimeZone();
    const res = await linkDiscordAction(code, timeZone);
    setIsLinking(false);
    if (res?.error) {
      setLinkError(res.error);
      return false;
    }
    setLinked({ username: res.discordUsername || 'your Discord account', timeZone });
    router.refresh();
    return true;
  };

  const handleLinkDiscord = async () => {
    if (!linkCode.trim()) {
      setLinkError('Enter the code the bot gave you.');
      return;
    }
    if (await linkWithCode(linkCode)) setLinkCode('');
  };

  const autoLink = useEffectEvent(async (code: string) => {
    groupRef.current?.scrollIntoView({ block: 'center' });
    // Left in the field on failure, so it can be retried or checked.
    if (!(await linkWithCode(code))) setLinkCode(code.toUpperCase());
    // After the action: a navigation started first holds it back.
    router.replace('/settings', { scroll: false });
  });
  // A ref survives Strict Mode's second effect run; a code redeems only once.
  const autoLinkedCode = useRef<string | null>(null);
  useEffect(() => {
    if (!codeParam || autoLinkedCode.current === codeParam) return;
    autoLinkedCode.current = codeParam;
    autoLink(codeParam);
  }, [codeParam]);

  const handleUnlink = async (discordUserId: string) => {
    await unlinkDiscordAction(discordUserId);
    router.refresh();
  };

  const handleZoneChange = async (discordUserId: string, zone: string) => {
    await setDiscordLinkTimeZoneAction(discordUserId, zone);
    router.refresh();
  };

  // A link without a zone is read in the server's, so that's what it shows.
  const zoneOptions = useMemo(
    () => timeZoneOptions(links.map((link) => link.timeZone ?? DEFAULT_TIMEZONE)),
    [links],
  );

  return (
    <Group ref={groupRef} title="trackurtime Discord bot">
      {linked && (
        <ResultBanner
          kind="success"
          text={`Linked ${linked.username} with timezone ${linked.timeZone}.`}
          onDismiss={() => setLinked(null)}
          dismissLabel="Dismiss link message"
        />
      )}
      {links.length > 0 && (
        <ul className="space-y-2">
          {links.map((link) => {
            const name = link.discordUsername || link.discordUserId;
            return (
              <ConnectionRow key={link.discordUserId} name={name}>
                <div className="w-47">
                  <Select
                    value={link.timeZone ?? DEFAULT_TIMEZONE}
                    options={zoneOptions}
                    onChange={(zone) => handleZoneChange(link.discordUserId, zone)}
                    aria-label={`Timezone for ${name}`}
                    className={SELECT}
                  />
                </div>
                <button type="button" onClick={() => handleUnlink(link.discordUserId)} className={button('quiet')}>
                  Unlink
                </button>
              </ConnectionRow>
            );
          })}
        </ul>
      )}
      <FieldRow>
        <Field label="Code from /link" htmlFor="link-code">
          <input
            id="link-code"
            value={linkCode}
            onChange={(e) => setLinkCode(e.target.value.toUpperCase())}
            placeholder="ABCD2345"
            maxLength={16}
            className={FIELD}
          />
        </Field>
        <button type="button" onClick={handleLinkDiscord} disabled={isLinking} className={button('secondary')}>
          {isLinking ? 'Linking…' : 'Link account'}
        </button>
      </FieldRow>
      <ErrorText>{linkError}</ErrorText>
    </Group>
  );
}
