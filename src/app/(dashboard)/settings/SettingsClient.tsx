'use client';

import React, { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Archive,
  ArchiveRestore,
  Trash2,
  Edit2,
  FileDown,
  FileUp,
  MessageSquareCode,
  Link2,
  Link2Off,
  GripVertical,
  GitCommitHorizontal,
  CalendarDays,
  X,
  Plus,
  KeyRound,
} from 'lucide-react';
import {
  addTagAction,
  updateTagAction,
  deleteTagAction,
  archiveTagAction,
  unarchiveTagAction,
  restoreTagAction,
  arrangeTagsAction,
} from '@/features/tags/server/actions';
import {
  stageLogAction,
  linkDiscordAction,
  setDiscordLinkTimeZoneAction,
  unlinkDiscordAction,
} from '@/features/import/server/actions';
import { changePasswordAction } from '@/features/auth/server/actions';
import TagSelect from '@/app/components/TagSelect';
import Select from '@/app/components/Select';
import {
  TAG_SCOPES,
  TAG_SCOPE_BADGES,
  TAG_SCOPE_LABELS,
  SUBTAG_DISPLAY_COOKIE,
  suggestTagColor,
  tagTreeOrder,
  type SubtagDisplay,
  type TagScope,
} from '@/lib/tags';
import { getBrowserTimeZone, SERVER_TIMEZONE, timeZoneOptions } from '@/lib/timezone';
import {
  WEEK_START_COOKIE,
  WEEK_START_LABELS,
  WEEK_START_OPTIONS,
  type WeekStart,
} from '@/lib/week';
import type { BuildInfo } from '@/lib/version';
import DateInput from '@/app/components/DateInput';
import { useConfirm } from '@/app/components/ConfirmDialog';
import { useUndo } from '@/app/components/UndoToast';
import type { McpTokenView } from '@/lib/mcp-tokens';
import McpTokens from './McpTokens';

interface Tag {
  id: number;
  name: string;
  color: string;
  isArchived: number;
  orderIndex: number;
  scope: string;
  parentId: number | null;
}

type DropSpot = { id: number; pos: 'before' | 'after' | 'inside' } | { id: 'end' };

/**
 * The active list after dropping `dragId` at `drop`, as the arrange action
 * takes it. `rows` is the list in display order; `isNested` says whether a row
 * shows under a parent. A parent moves with its subtags.
 */
function layoutAfterDrop(
  rows: Tag[],
  isNested: (t: Tag) => boolean,
  dragId: number,
  drop: DropSpot,
): { id: number; parentId: number | null }[] {
  const dragged = rows.find((t) => t.id === dragId)!;
  const group = isNested(dragged)
    ? [dragged]
    : [dragged, ...rows.filter((t) => isNested(t) && t.parentId === dragId)];
  const rest = rows.filter((t) => !group.includes(t));
  // Index just past a top-level row's subtags.
  const groupEnd = (rootId: number) => {
    let i = rest.findIndex((t) => t.id === rootId) + 1;
    while (i < rest.length && isNested(rest[i]) && rest[i].parentId === rootId) i++;
    return i;
  };

  let at = rest.length;
  let parentId: number | null = null;
  if (drop.id !== 'end') {
    const target = rest.find((t) => t.id === drop.id)!;
    const nested = isNested(target);
    if (drop.pos === 'inside') {
      parentId = target.id;
      at = groupEnd(target.id);
    } else if (drop.pos === 'before') {
      parentId = nested ? target.parentId : null;
      at = rest.indexOf(target);
    } else {
      parentId = nested ? target.parentId : null;
      at = nested ? rest.indexOf(target) + 1 : groupEnd(target.id);
    }
  }

  rest.splice(at, 0, ...group);
  return rest.map((t) => ({ id: t.id, parentId: t.id === dragId ? parentId : t.parentId }));
}

/**
 * Build timestamps are baked in as UTC ISO strings. Formatted in UTC rather
 * than the viewer's zone so the server and client render the same string and
 * hydration stays quiet.
 */
function formatBuildTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  })} UTC`;
}

interface DiscordLinkView {
  discordUserId: string;
  discordUsername: string | null;
  timeZone: string | null;
}

interface SettingsClientProps {
  initialTags: Tag[];
  buildInfo: BuildInfo;
  weekStart: WeekStart;
  subtagDisplay: SubtagDisplay;
  discordLinks: DiscordLinkView[];
  mcpTokens: McpTokenView[];
}

const SUBTAG_DISPLAY_LABELS: Record<SubtagDisplay, string> = {
  child: 'Subtag',
  parent: 'Parent tag',
};

function ResultBanner({
  kind,
  text,
  onDismiss,
  dismissLabel,
  ref,
}: {
  kind: 'success' | 'error';
  text: string;
  onDismiss: () => void;
  dismissLabel: string;
  ref?: React.Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={ref}
      role="status"
      className={`flex items-start gap-3 rounded-lg border px-3 py-2 text-xs ${
        kind === 'success'
          ? 'border-green-500/40 bg-green-500/10 text-green-300'
          : 'border-red-500/40 bg-red-500/10 text-red-300'
      }`}
    >
      <span className="flex-1 font-semibold">{text}</span>
      <button
        type="button"
        onClick={onDismiss}
        className="shrink-0 text-current opacity-70 hover:opacity-100 cursor-pointer"
        aria-label={dismissLabel}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export default function SettingsClient({ initialTags, buildInfo, weekStart, subtagDisplay, discordLinks, mcpTokens }: SettingsClientProps) {
  const router = useRouter();
  const { confirm } = useConfirm();
  const { raiseUndo } = useUndo();
  const searchParams = useSearchParams();

  // --- ICS import result ---
  // The ICS import is a plain multipart form POST, so the route reports its
  // outcome by redirecting back here with `?success=` or `?error=`. Lift that
  // into state on arrival and strip it from the URL: the banner stays until
  // it's dismissed, but a refresh or a shared link won't resurrect the result
  // of an import that already happened.
  const successParam = searchParams.get('success');
  const errorParam = searchParams.get('error');
  const importParam = successParam ?? errorParam;
  const [importResult, setImportResult] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  // Adjust-state-during-render so the message is captured before the effect
  // below clears the query string out from under it.
  const [prevImportParam, setPrevImportParam] = useState<string | null>(null);
  if (importParam !== prevImportParam) {
    setPrevImportParam(importParam);
    if (importParam) {
      setImportResult({ kind: successParam ? 'success' : 'error', text: importParam });
    }
  }
  useEffect(() => {
    if (importParam) router.replace('/settings', { scroll: false });
  }, [importParam, router]);
  // Import is the third section down, so the redirect lands the page well above
  // the banner — scroll it into view, or the one thing the user is waiting for
  // is the one thing they don't see. Instant rather than smooth: this lands on
  // a fresh page load, where an animated scroll reads as the page moving on its
  // own, and it needs no reduced-motion caveat. Runs on dismissal too, where the
  // ref is already null and this is a no-op.
  const importBannerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    importBannerRef.current?.scrollIntoView({ block: 'center' });
  }, [importResult]);

  // --- Week start ---
  // A cookie rather than a row: every page that draws a week reads it on the
  // server, before the client runs. Refresh so they re-render with the new one.
  const handleWeekStartChange = (value: WeekStart) => {
    document.cookie = `${WEEK_START_COOKIE}=${value}; path=/; max-age=31536000; SameSite=Lax`;
    router.refresh();
  };

  const handleSubtagDisplayChange = (value: SubtagDisplay) => {
    document.cookie = `${SUBTAG_DISPLAY_COOKIE}=${value}; path=/; max-age=31536000; SameSite=Lax`;
    router.refresh();
  };

  // --- Tags list state ---
  const [tagsList, setTagsList] = useState<Tag[]>(initialTags);

  // --- Add Tag State ---
  const [newTagName, setNewTagName] = useState('');
  // Null until the user picks one, so the suggestion follows the tag list.
  const [pickedTagColor, setPickedTagColor] = useState<string | null>(null);
  const newTagColor = pickedTagColor ?? suggestTagColor(tagsList.map((t) => t.color));
  const [newTagScope, setNewTagScope] = useState<TagScope>('both');
  const [newTagParent, setNewTagParent] = useState<number | null>(null);
  const [addTagError, setAddTagError] = useState('');

  // --- Edit Tag Modal State ---
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingTag, setEditingTag] = useState<Tag | null>(null);
  const [editTagName, setEditTagName] = useState('');
  const [editTagColor, setEditTagColor] = useState('');
  const [editTagScope, setEditTagScope] = useState<TagScope>('both');
  const [editTagParent, setEditTagParent] = useState<number | null>(null);
  const [editTagError, setEditTagError] = useState('');

  // --- Import/Export States ---
  const [importTag, setImportTag] = useState('');
  // Set client-side only (matches TimezoneSync's approach) so the hidden
  // input's value doesn't differ between the server-rendered and hydrated
  // markup — getBrowserTimeZone() would report the server's own timezone
  // during SSR, not the visiting browser's.
  const [browserTz, setBrowserTz] = useState('');
  React.useEffect(() => {
    setBrowserTz(getBrowserTimeZone());
  }, []);
  
  // --- Discord Log State ---
  const [logText, setLogText] = useState('');
  const [logDateOverride, setLogDateOverride] = useState('');
  const [logError, setLogError] = useState('');
  const [isLogStaging, setIsLogStaging] = useState(false);

  // --- Discord Link State ---
  // `/link` in Discord opens this page with `?code=`, which links right away;
  // the banner names the account, so a link from someone else is easy to spot.
  const codeParam = searchParams.get('code');
  const [linkCode, setLinkCode] = useState('');
  const discordSectionRef = useRef<HTMLElement>(null);
  const [linkError, setLinkError] = useState('');
  const [linked, setLinked] = useState<{ username: string; timeZone: string } | null>(null);
  const [isLinking, setIsLinking] = useState(false);

  // --- Password State ---
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordResult, setPasswordResult] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [isChangingPassword, setIsChangingPassword] = useState(false);

  // --- ICS Export State ---
  // Tag ids to export. Null means every tag, so newly added tags are included.
  const [exportTagIds, setExportTagIds] = useState<Set<number> | null>(null);
  const [exportStartDate, setExportStartDate] = useState('');
  const [exportEndDate, setExportEndDate] = useState('');

  const activeTags = tagTreeOrder(tagsList.filter((t) => !t.isArchived));
  const archivedTags = tagsList.filter((t) => t.isArchived === 1);
  const activeIds = new Set(activeTags.map((t) => t.id));
  // A subtag of an archived tag shows as top-level until its parent is back.
  const isNested = (t: Tag) => t.parentId != null && activeIds.has(t.parentId);
  const hasSubtags = (id: number) => tagsList.some((t) => t.parentId === id);
  const activeGroups = activeTags
    .filter((t) => !isNested(t))
    .map((root) => ({ root, children: activeTags.filter((t) => isNested(t) && t.parentId === root.id) }));

  // Drag to reorder, or onto the middle of a top-level tag to nest under it.
  const [dragId, setDragId] = useState<number | null>(null);
  const [drop, setDrop] = useState<DropSpot | null>(null);
  const [arrangeError, setArrangeError] = useState('');
  const dragged = activeTags.find((t) => t.id === dragId);

  const hasVisibleSubtags = (id: number) => activeTags.some((t) => isNested(t) && t.parentId === id);
  const dropKey = (d: DropSpot | null) => (d ? ('pos' in d ? `${d.id}:${d.pos}` : 'end') : '');

  const handleDragOver = (e: React.DragEvent, target: Tag) => {
    if (!dragged) return;
    if (target.id === dragged.id || (isNested(target) && target.parentId === dragged.id)) {
      setDrop(null);
      return;
    }
    e.preventDefault();
    const canNest = !hasSubtags(dragged.id);
    const rect = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - rect.top) / rect.height;
    let next: DropSpot;
    if (isNested(target)) {
      // A parent can't land among another tag's subtags, so it goes after that group.
      next = canNest
        ? { id: target.id, pos: y < 0.5 ? 'before' : 'after' }
        : { id: target.parentId!, pos: 'after' };
    } else if (y < 0.25) {
      next = { id: target.id, pos: 'before' };
    } else if (canNest && (y < 0.75 || hasVisibleSubtags(target.id))) {
      next = { id: target.id, pos: 'inside' };
    } else {
      next = { id: target.id, pos: y < 0.5 ? 'before' : 'after' };
    }
    if (dropKey(next) !== dropKey(drop)) setDrop(next);
  };

  const handleDragEnd = () => {
    setDragId(null);
    setDrop(null);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    if (dragId === null || !drop) return handleDragEnd();
    const layout = layoutAfterDrop(activeTags, isNested, dragId, drop);
    handleDragEnd();

    const previous = tagsList;
    const position = new Map(layout.map((t, i) => [t.id, { orderIndex: i + 1, parentId: t.parentId }]));
    setTagsList(tagsList.map((t) => ({ ...t, ...position.get(t.id) })));
    setArrangeError('');
    const res = await arrangeTagsAction(layout);
    if (res.error) {
      setTagsList(previous);
      setArrangeError(res.error);
    } else {
      router.refresh();
    }
  };

  // Add tag handler
  const handleAddTagSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddTagError('');
    try {
      await addTagAction(newTagName, newTagColor, newTagScope, newTagParent);
      setNewTagName('');
      setPickedTagColor(null);
      setNewTagScope('both');
      setNewTagParent(null);
      // Refresh local page data
      router.refresh();
    } catch (e: any) {
      setAddTagError(e.message || 'Failed to add tag');
    }
  };

  // Edit tag handlers
  const handleOpenEditModal = (tag: Tag) => {
    setEditingTag(tag);
    setEditTagName(tag.name);
    setEditTagColor(tag.color);
    setEditTagScope((tag.scope as TagScope) ?? 'both');
    setEditTagParent(tag.parentId);
    setEditTagError('');
    setShowEditModal(true);
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTag) return;
    setEditTagError('');
    try {
      await updateTagAction(editingTag.id, editTagName, editTagColor, editTagScope, editTagParent);
      setShowEditModal(false);
      setEditingTag(null);
      router.refresh();
    } catch (e: any) {
      setEditTagError(e.message || 'Failed to update tag');
    }
  };

  // Archive / unarchive handlers
  const handleArchive = async (tagId: number, name: string) => {
    const ok = await confirm({
      title: `Archive tag “${name}”?`,
      message: 'You won’t be able to assign it to new events, but it will still show on the calendar.',
      confirmLabel: 'Archive',
    });
    if (ok) {
      await archiveTagAction(tagId);
      router.refresh();
      raiseUndo({
        message: `Archived “${name}”`,
        undo: async () => {
          await unarchiveTagAction(tagId);
          router.refresh();
        },
      });
    }
  };

  const handleUnarchive = async (tagId: number) => {
    await unarchiveTagAction(tagId);
    router.refresh();
  };

  // Delete tag with check for associated events
  const handleDeleteTag = async (tagId: number, name: string) => {
    // Query our api route handler to check if tag is in use
    let count = 0;
    try {
      const res = await fetch(`/api/events?tag=${encodeURIComponent(name)}`);
      const data = await res.json();
      count = data.events ? data.events.length : 0;
    } catch {
      // Still offer the delete, just without the count.
    }

    const subtags = tagsList.filter((t) => t.parentId === tagId).length;
    const message = [
      count > 0 && `It’s used by ${count} event${count === 1 ? '' : 's'}, which will become untagged.`,
      subtags > 0 && `Its ${subtags === 1 ? 'subtag' : `${subtags} subtags`} will become top-level.`,
    ].filter(Boolean).join(' ');
    const ok = await confirm({
      title: `Delete tag “${name}”?`,
      message: message || undefined,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (ok) {
      const snapshot = await deleteTagAction(tagId);
      router.refresh();
      raiseUndo({
        message: `Deleted “${name}”`,
        undo: async () => {
          const res = await restoreTagAction(snapshot);
          router.refresh();
          if (res.error) raiseUndo({ message: res.error, undo: null });
        },
      });
    }
  };

  // Stage Discord Log handler
  const handleStageLog = async () => {
    setLogError('');
    if (!logText.trim()) {
      setLogError('Paste some log text first.');
      return;
    }

    setIsLogStaging(true);
    try {
      const res = await stageLogAction(logText, logDateOverride || null, getBrowserTimeZone());
      if (res?.error) {
        setLogError(res.error);
        setIsLogStaging(false);
      } else if (res?.success && res.dateUsed) {
        // Redirect to calendar view for the resolved date
        router.push(`/calendar/${res.dateUsed}`);
      }
    } catch (e: any) {
      setLogError(e.message || 'Network error staging log');
      setIsLogStaging(false);
    }
  };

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
    discordSectionRef.current?.scrollIntoView({ block: 'center' });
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

  const handleUnlinkDiscord = async (discordUserId: string) => {
    await unlinkDiscordAction(discordUserId);
    router.refresh();
  };

  // A link without a zone is read in the server's, so that's what it shows.
  const linkZoneOptions = useMemo(
    () => timeZoneOptions(discordLinks.map((link) => link.timeZone ?? SERVER_TIMEZONE)),
    [discordLinks],
  );

  const handleDiscordZoneChange = async (discordUserId: string, zone: string) => {
    await setDiscordLinkTimeZoneAction(discordUserId, zone);
    router.refresh();
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordResult(null);
    if (!currentPassword || !newPassword) {
      setPasswordResult({ kind: 'error', text: 'Fill in your current and new password.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordResult({ kind: 'error', text: 'New passwords do not match.' });
      return;
    }

    setIsChangingPassword(true);
    const res = await changePasswordAction(currentPassword, newPassword);
    setIsChangingPassword(false);
    if (res.error) {
      setPasswordResult({ kind: 'error', text: res.error });
      return;
    }
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPasswordResult({ kind: 'success', text: 'Password changed.' });
  };

  const exportSelected = exportTagIds ?? new Set(tagsList.map((t) => t.id));
  const toggleExportTag = (id: number) => {
    const next = new Set(exportSelected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExportTagIds(next.size === tagsList.length ? null : next);
  };

  // Export handler
  const handleExport = () => {
    let url = '/api/export-ics?';
    const params = [];
    if (exportTagIds) params.push(`tags=${[...exportTagIds].join(',')}`);
    if (exportStartDate) params.push(`start_date=${exportStartDate}`);
    if (exportEndDate) params.push(`end_date=${exportEndDate}`);
    url += params.join('&');
    window.location.href = url;
  };

  // Sync state if initialTags changes
  React.useEffect(() => {
    setTagsList(initialTags);
  }, [initialTags]);

  const renderActiveRow = (tag: Tag) => {
    const nested = isNested(tag);
    const spot = drop && 'pos' in drop && drop.id === tag.id ? drop.pos : null;
    const isDragged = dragged && (tag.id === dragged.id || (nested && tag.parentId === dragged.id));
    return (
      <div
        key={tag.id}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', tag.name);
          setDragId(tag.id);
        }}
        onDragOver={(e) => handleDragOver(e, tag)}
        onDrop={handleDrop}
        onDragEnd={handleDragEnd}
        className={`relative flex items-center justify-between p-3 rounded-lg border cursor-grab active:cursor-grabbing transition-all select-none ${
          nested ? 'ml-6 lg:ml-8' : ''
        } ${
          spot === 'inside'
            ? 'bg-primary/15 border-primary'
            : 'bg-secondary/35 border-border/40 hover:bg-secondary/55'
        } ${isDragged ? 'opacity-50' : ''}`}
      >
        {spot === 'before' && (
          <div className="absolute inset-x-0 -top-1 h-0.5 rounded bg-primary pointer-events-none" />
        )}
        {/* A top-level tag's 'after' line is drawn under its whole group. */}
        {spot === 'after' && nested && (
          <div className="absolute inset-x-0 -bottom-1 h-0.5 rounded bg-primary pointer-events-none" />
        )}
        <div className="flex items-center gap-3 truncate">
          <GripVertical className="h-4 w-4 text-muted-foreground cursor-grab flex-shrink-0" />
          <span className="w-3.5 h-3.5 rounded-full flex-shrink-0" style={{ backgroundColor: tag.color }}></span>
          <span className="text-sm font-semibold truncate text-foreground">{tag.name}</span>
          {tag.scope !== 'both' && (
            <span className="shrink-0 px-1.5 py-0.5 rounded bg-secondary border border-border text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              {TAG_SCOPE_BADGES[tag.scope as keyof typeof TAG_SCOPE_BADGES]}
            </span>
          )}
        </div>
        
        <div className="flex items-center gap-1.5 lg:gap-2 shrink-0">
          <button
            onClick={() => handleOpenEditModal(tag)}
            aria-label="Edit tag"
            title="Edit"
            className="p-1.5 lg:px-2 lg:py-1 bg-secondary hover:bg-muted border border-border text-xs rounded font-semibold text-foreground cursor-pointer transition flex items-center gap-1"
          >
            <Edit2 className="h-3 w-3" />
            <span className="hidden lg:inline">Edit</span>
          </button>
          <button
            onClick={() => handleArchive(tag.id, tag.name)}
            aria-label="Archive tag"
            title="Archive"
            className="p-1.5 lg:px-2 lg:py-1 bg-secondary hover:bg-muted border border-border text-xs rounded font-semibold text-amber-400 cursor-pointer transition flex items-center gap-1"
          >
            <Archive className="h-3 w-3" />
            <span className="hidden lg:inline">Archive</span>
          </button>
          <button
            onClick={() => handleDeleteTag(tag.id, tag.name)}
            aria-label="Delete tag"
            title="Delete"
            className="p-1.5 lg:px-2 lg:py-1 bg-red-950/20 hover:bg-red-900/30 border border-red-900/30 text-xs rounded font-semibold text-red-400 cursor-pointer transition flex items-center gap-1"
          >
            <Trash2 className="h-3 w-3" />
            <span className="hidden lg:inline">Delete</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    // Settings scrolls in its own container rather than letting the layout's
    // <main> scroll, matching every other page. On a phone a viewport-filling
    // <main> is the scroller the browser treats as the page root, and root
    // scrollbars are OS-drawn overlays that ignore ::-webkit-scrollbar — so
    // this page got a different-looking bar from the rest of the app.
    <div className="flex-1 min-h-0 overflow-y-auto">
      <div className="p-4 lg:p-8 space-y-6 lg:space-y-8 max-w-4xl mx-auto">

      {/* Tag Management */}
      <section className="bg-card rounded-xl border border-border p-4 lg:p-6 space-y-6">
        <div className="flex items-center gap-3">
          <Edit2 className="h-5 w-5 text-primary" />
          <h2 className="text-xl font-bold tracking-tight">Tag Management</h2>
        </div>

        {/* Active tag list */}
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Active Tags</h3>
          <p className="text-xs text-muted-foreground">
            Drag to reorder. Drop a tag onto another to make it a subtag.
          </p>
          <div className="space-y-1.5" id="tag-list">
            {activeGroups.map(({ root, children }) => (
              <div key={root.id} className="relative space-y-1.5">
                {renderActiveRow(root)}
                {children.map((child) => renderActiveRow(child))}
                {drop && 'pos' in drop && drop.id === root.id && drop.pos === 'after' && (
                  <div className="absolute inset-x-0 -bottom-1 h-0.5 rounded bg-primary pointer-events-none" />
                )}
              </div>
            ))}
            {dragged && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  if (drop?.id !== 'end') setDrop({ id: 'end' });
                }}
                onDrop={handleDrop}
                className={`p-3 rounded-lg border border-dashed text-xs text-center transition ${
                  drop?.id === 'end' ? 'border-primary text-primary bg-primary/10' : 'border-border text-muted-foreground'
                }`}
              >
                Drop here to move to the end as a top-level tag
              </div>
            )}
          </div>
          {arrangeError && <p className="text-xs text-red-400">{arrangeError}</p>}
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center gap-2 lg:gap-4">
          <label className="text-sm font-semibold text-foreground lg:w-48" htmlFor="subtag-display">
            Color subtagged events by
          </label>
          <Select<SubtagDisplay>
            id="subtag-display"
            value={subtagDisplay}
            onChange={handleSubtagDisplayChange}
            className="lg:w-56 rounded bg-secondary border border-border px-3 py-1.5 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
            options={(['child', 'parent'] as const).map((v) => ({ value: v, label: SUBTAG_DISPLAY_LABELS[v] }))}
          />
        </div>

        {/* Collapsible Archived Tags */}
        <details className="border border-border/50 rounded-lg overflow-hidden bg-secondary/15 transition-all">
          <summary className="px-4 py-3 bg-secondary/30 font-semibold text-sm cursor-pointer select-none flex items-center justify-between hover:bg-secondary/45">
            <span>Archived Tags</span>
            <span className="text-xs text-muted-foreground">▼</span>
          </summary>
          <div className="p-4 border-t border-border/50 space-y-2 bg-card">
            {archivedTags.length > 0 ? (
              archivedTags.map((tag) => (
                <div
                  key={tag.id}
                  className="flex items-center justify-between p-3 bg-secondary/20 rounded-lg border border-border/40 opacity-75"
                >
                  <div className="flex items-center gap-3 truncate">
                    <span className="w-3.5 h-3.5 rounded-full flex-shrink-0" style={{ backgroundColor: tag.color }}></span>
                    <span className="text-sm font-semibold truncate line-through text-muted-foreground">{tag.name}</span>
                  </div>
                  
                  <div className="flex items-center gap-1.5 lg:gap-2 shrink-0">
                    <button
                      onClick={() => handleUnarchive(tag.id)}
                      aria-label="Unarchive tag"
                      title="Unarchive"
                      className="p-1.5 lg:px-2 lg:py-1 bg-secondary hover:bg-muted border border-border text-xs rounded font-semibold text-foreground cursor-pointer transition flex items-center gap-1"
                    >
                      <ArchiveRestore className="h-3 w-3" />
                      <span className="hidden lg:inline">Unarchive</span>
                    </button>
                    <button
                      onClick={() => handleDeleteTag(tag.id, tag.name)}
                      aria-label="Delete tag"
                      title="Delete"
                      className="p-1.5 lg:px-2 lg:py-1 bg-red-950/20 hover:bg-red-900/30 border border-red-900/30 text-xs rounded font-semibold text-red-400 cursor-pointer transition flex items-center gap-1"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span className="hidden lg:inline">Delete</span>
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted-foreground text-center py-2">No archived tags.</p>
            )}
          </div>
        </details>

        {/* Add Tag Inline Form */}
        <div className="bg-secondary/25 border border-border/40 rounded-xl p-4 space-y-3">
          <h4 className="text-sm font-bold text-foreground">Add New Tag</h4>
          <form onSubmit={handleAddTagSubmit} className="flex flex-col lg:flex-row lg:items-end gap-3">
            <div className="flex-1 w-full">
              <label className="block text-xs font-semibold text-muted-foreground uppercase">Tag Name</label>
              <input
                type="text"
                required
                placeholder="Work, Health, Hobbies..."
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                className="mt-1 block w-full rounded bg-secondary border border-border px-3 py-1.5 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
            {/* Own row on mobile: alongside color + button it overflows. */}
            <div className="w-full lg:w-44 shrink-0">
              <label className="block text-xs font-semibold text-muted-foreground uppercase" htmlFor="new-tag-scope">
                Use for
              </label>
              <Select
                id="new-tag-scope"
                value={newTagScope}
                onChange={setNewTagScope}
                className="mt-1 w-full rounded bg-secondary border border-border px-2 py-1.5 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
                options={TAG_SCOPES.map((scope) => ({ value: scope, label: TAG_SCOPE_LABELS[scope] }))}
              />
            </div>
            <div className="w-full lg:w-44 shrink-0">
              <label className="block text-xs font-semibold text-muted-foreground uppercase" htmlFor="new-tag-parent">
                Subtag of
              </label>
              <Select<number>
                id="new-tag-parent"
                value={newTagParent ?? 0}
                onChange={(v) => setNewTagParent(v || null)}
                className="mt-1 w-full rounded bg-secondary border border-border px-2 py-1.5 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
                options={[
                  { value: 0, label: 'None (top-level)' },
                  ...activeTags.filter((t) => t.parentId == null).map((t) => ({ value: t.id, label: t.name })),
                ]}
              />
            </div>
            {/* Color + button always share a row (even on mobile) and stay
                bottom-aligned to each other via this inner items-end, which
                doesn't depend on the outer row's own breakpoint-gated
                alignment — that's what kept drifting out of sync with the
                Discord Log button above. */}
            <div className="flex items-end gap-3 shrink-0">
              <div className="shrink-0 w-24">
                <label className="block text-xs font-semibold text-muted-foreground uppercase">Color</label>
                <input
                  type="color"
                  value={newTagColor}
                  onChange={(e) => setPickedTagColor(e.target.value)}
                  className="mt-1 block w-full h-8 rounded bg-secondary border border-border px-1 py-0.5 cursor-pointer"
                />
              </div>
              <button
                type="submit"
                className="shrink-0 px-4 py-2 bg-primary hover:bg-muted text-primary-foreground rounded text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Tag
              </button>
            </div>
          </form>
          {addTagError && <p className="text-xs text-red-400 mt-1">{addTagError}</p>}
        </div>
      </section>

      {/* Import Calendar */}
      <section className="bg-card rounded-xl border border-border p-4 lg:p-6 space-y-6">
        <div className="flex items-center gap-3">
          <FileUp className="h-5 w-5 text-primary" />
          <h2 className="text-xl font-bold tracking-tight">Import Google Calendar</h2>
        </div>
        <p className="text-xs text-muted-foreground">
          Import events from a Google Calendar <code className="bg-secondary px-1 rounded text-primary">.ics</code> file.
        </p>

        {importResult && (
          <ResultBanner
            ref={importBannerRef}
            kind={importResult.kind}
            text={importResult.text}
            onDismiss={() => setImportResult(null)}
            dismissLabel="Dismiss import message"
          />
        )}

        <form action="/api/import-ics" method="POST" encType="multipart/form-data" className="space-y-4">
          <input type="hidden" name="browser_tz" value={browserTz} />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-muted-foreground uppercase">ICS File</label>
              <input
                type="file"
                name="ics_file"
                accept=".ics"
                required
                className="mt-1 block w-full bg-secondary border border-border rounded px-3 py-1.5 text-xs text-foreground cursor-pointer"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-muted-foreground uppercase">Assign Tag</label>
              <TagSelect
                tags={activeTags}
                value={importTag}
                onChange={setImportTag}
                name="import_tag"
                className="mt-1 w-full bg-secondary border border-border rounded px-3 py-2 text-xs text-foreground cursor-pointer"
              />
            </div>
          </div>
          <button
            type="submit"
            className="px-4 py-2 bg-primary hover:bg-muted text-primary-foreground rounded text-xs font-bold transition cursor-pointer"
          >
            Import ICS File
          </button>
        </form>
      </section>

      {/* Import Discord Log */}
      <section className="bg-card rounded-xl border border-border p-4 lg:p-6 space-y-6">
        <div className="flex items-center gap-3">
          <MessageSquareCode className="h-5 w-5 text-primary" />
          <h2 className="text-xl font-bold tracking-tight">Import Discord Log</h2>
        </div>
        <p className="text-xs text-muted-foreground">
          Paste your shorthand log below. The chronological alignment logic will stage these events in pending mode.
        </p>

        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-end gap-3">
            <div className="w-full lg:w-48">
              <label className="block text-xs font-semibold text-muted-foreground uppercase">
                Date Override <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <DateInput
                value={logDateOverride}
                onChange={setLogDateOverride}
                className="mt-1 block w-full rounded bg-secondary border border-border px-3 py-1.5 text-xs text-foreground"
              />
            </div>
            <button
              onClick={handleStageLog}
              disabled={isLogStaging}
              className="px-4 py-2 bg-primary hover:bg-muted disabled:opacity-50 text-primary-foreground rounded text-xs font-bold transition cursor-pointer"
            >
              {isLogStaging ? 'Staging...' : 'Stage Discord Log'}
            </button>
          </div>

          <div>
            <textarea
              value={logText}
              onChange={(e) => setLogText(e.target.value)}
              placeholder="Paste Discord text log here...&#10;&#10;Example:&#10;--- Today at 9:00 AM ---&#10;900 Wake up&#10;930 Breakfast&#10;1030 Work&#10;1200 Lunch"
              rows={6}
              className="block w-full rounded bg-secondary border border-border px-3 py-2 text-xs font-mono text-foreground resize-vertical"
            />
          </div>

          {logError && <p className="text-xs text-red-400 mt-1">{logError}</p>}
        </div>
      </section>

      {/* Export Calendar */}
      <section className="bg-card rounded-xl border border-border p-4 lg:p-6 space-y-6">
        <div className="flex items-center gap-3">
          <FileDown className="h-5 w-5 text-primary" />
          <h2 className="text-xl font-bold tracking-tight">Export Calendar</h2>
        </div>
        <p className="text-xs text-muted-foreground">
          Export events as <code className="bg-secondary px-1 rounded text-primary">.ics</code> files, one per tag. Picking one tag downloads its file; picking several downloads a ZIP.
        </p>

        <div>
          <div className="flex items-center gap-3">
            <span className="block text-xs font-semibold text-muted-foreground uppercase">Tags</span>
            <button
              type="button"
              onClick={() => setExportTagIds(null)}
              className="text-xs text-muted-foreground hover:text-foreground cursor-pointer"
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setExportTagIds(new Set())}
              className="text-xs text-muted-foreground hover:text-foreground cursor-pointer"
            >
              None
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {tagsList.map((t) => {
              const on = exportSelected.has(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleExportTag(t.id)}
                  className={`flex items-center gap-1.5 px-2 py-1 text-xs font-semibold rounded-md border border-border bg-secondary transition cursor-pointer ${
                    on ? 'hover:bg-muted' : 'opacity-40 line-through'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: t.color }} />
                  {t.name}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-muted-foreground uppercase">Start Date <span className="font-normal text-muted-foreground">(optional)</span></label>
            <DateInput
              value={exportStartDate}
              onChange={setExportStartDate}
              className="mt-1 block w-full bg-secondary border border-border rounded px-3 py-1.5 text-xs text-foreground"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-muted-foreground uppercase">End Date <span className="font-normal text-muted-foreground">(optional)</span></label>
            <DateInput
              value={exportEndDate}
              onChange={setExportEndDate}
              className="mt-1 block w-full bg-secondary border border-border rounded px-3 py-1.5 text-xs text-foreground"
            />
          </div>
        </div>
        
        <button
          onClick={handleExport}
          disabled={exportSelected.size === 0}
          className="px-4 py-2 bg-primary hover:bg-muted disabled:opacity-50 text-primary-foreground rounded text-xs font-bold transition cursor-pointer disabled:cursor-not-allowed"
        >
          {exportSelected.size === 0
            ? 'Pick a tag to export'
            : exportSelected.size === 1
              ? 'Export .ics'
              : `Export ZIP (${exportSelected.size} tags)`}
        </button>
      </section>

      {/* Calendar preferences */}
      <section className="bg-card rounded-xl border border-border p-4 lg:p-6 space-y-4">
        <div className="flex items-center gap-3">
          <CalendarDays className="h-5 w-5 text-primary" />
          <h2 className="text-xl font-bold tracking-tight">Calendar</h2>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center gap-2 lg:gap-4">
          <label className="text-sm font-semibold text-foreground lg:w-48" htmlFor="week-start">
            Week starts on
          </label>
          <Select<WeekStart>
            id="week-start"
            value={weekStart}
            onChange={handleWeekStartChange}
            className="lg:w-56 rounded bg-secondary border border-border px-3 py-1.5 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
            options={WEEK_START_OPTIONS.map((day) => ({ value: day, label: WEEK_START_LABELS[day] }))}
          />
        </div>
      </section>

      {/* Account */}
      <section className="bg-card rounded-xl border border-border p-4 lg:p-6 space-y-6">
        <div className="flex items-center gap-3">
          <KeyRound className="h-5 w-5 text-primary" />
          <h2 className="text-xl font-bold tracking-tight">Change Password</h2>
        </div>
        <p className="text-xs text-muted-foreground">
          Forgot your password? Reach out to <span className="font-semibold text-foreground">zweezwee</span> on Discord.
        </p>

        <form onSubmit={handleChangePassword} className="flex flex-col lg:flex-row lg:items-end gap-3">
          <div className="w-full lg:w-48">
            <label className="block text-xs font-semibold text-muted-foreground uppercase">Current Password</label>
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              className="mt-1 block w-full rounded bg-secondary border border-border px-3 py-1.5 text-xs text-foreground"
            />
          </div>
          <div className="w-full lg:w-48">
            <label className="block text-xs font-semibold text-muted-foreground uppercase">New Password</label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              className="mt-1 block w-full rounded bg-secondary border border-border px-3 py-1.5 text-xs text-foreground"
            />
          </div>
          <div className="w-full lg:w-48">
            <label className="block text-xs font-semibold text-muted-foreground uppercase">Confirm New Password</label>
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              className="mt-1 block w-full rounded bg-secondary border border-border px-3 py-1.5 text-xs text-foreground"
            />
          </div>
          <button
            type="submit"
            disabled={isChangingPassword}
            className="px-4 py-2 bg-primary hover:bg-muted disabled:opacity-50 text-primary-foreground rounded text-xs font-bold transition cursor-pointer"
          >
            {isChangingPassword ? 'Saving...' : 'Change Password'}
          </button>
        </form>

        {passwordResult && (
          <p className={`text-xs ${passwordResult.kind === 'error' ? 'text-red-400' : 'text-green-400'}`}>
            {passwordResult.text}
          </p>
        )}
      </section>

      {/* Discord Bot */}
      <section ref={discordSectionRef} className="bg-card rounded-xl border border-border p-4 lg:p-6 space-y-6">
        <div className="flex items-center gap-3">
          <Link2 className="h-5 w-5 text-primary" />
          <h2 className="text-xl font-bold tracking-tight">Discord Bot</h2>
        </div>
        <p className="text-xs text-muted-foreground">
          Run <code className="bg-secondary px-1 rounded text-primary">/link</code> in Discord and open the link it
          gives you, or paste its code here. A new link starts in this browser&apos;s timezone; change it below when
          you travel.
        </p>

        {linked && (
          <ResultBanner
            kind="success"
            text={`Linked ${linked.username} with timezone ${linked.timeZone}.`}
            onDismiss={() => setLinked(null)}
            dismissLabel="Dismiss link message"
          />
        )}

        {discordLinks.length > 0 && (
          <ul className="space-y-2">
            {discordLinks.map((link) => (
              <li
                key={link.discordUserId}
                className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 rounded bg-secondary border border-border px-3 py-2"
              >
                <span className="text-xs text-foreground font-mono">
                  {link.discordUsername || link.discordUserId}
                </span>
                <div className="flex items-center gap-3">
                  <Select
                    value={link.timeZone ?? SERVER_TIMEZONE}
                    options={linkZoneOptions}
                    onChange={(zone) => handleDiscordZoneChange(link.discordUserId, zone)}
                    aria-label={`Timezone for ${link.discordUsername || link.discordUserId}`}
                    className="text-xs"
                  />
                  <button
                    onClick={() => handleUnlinkDiscord(link.discordUserId)}
                    className="flex items-center gap-1 text-xs text-red-400 hover:text-red-300 transition cursor-pointer"
                  >
                    <Link2Off className="h-3.5 w-3.5" />
                    Unlink
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-col lg:flex-row lg:items-end gap-3">
          <div className="w-full lg:w-48">
            <label className="block text-xs font-semibold text-muted-foreground uppercase">Link Code</label>
            <input
              value={linkCode}
              onChange={(e) => setLinkCode(e.target.value.toUpperCase())}
              placeholder="ABCD2345"
              maxLength={16}
              className="mt-1 block w-full rounded bg-secondary border border-border px-3 py-1.5 text-xs font-mono tracking-widest text-foreground"
            />
          </div>
          <button
            onClick={handleLinkDiscord}
            disabled={isLinking}
            className="px-4 py-2 bg-primary hover:bg-muted disabled:opacity-50 text-primary-foreground rounded text-xs font-bold transition cursor-pointer"
          >
            {isLinking ? 'Linking...' : 'Link Discord Account'}
          </button>
        </div>

        {linkError && <p className="text-xs text-red-400">{linkError}</p>}
      </section>

      <McpTokens tokens={mcpTokens} />

      {/* Build info */}
      <footer className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 pb-2 text-xs text-muted-foreground">
        <GitCommitHorizontal className="h-4 w-4" />
        <span>Running</span>
        {buildInfo.commitUrl && buildInfo.shortCommit ? (
          <a
            href={buildInfo.commitUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-foreground underline underline-offset-2 hover:text-primary transition"
          >
            {buildInfo.shortCommit}
          </a>
        ) : (
          <span className="font-mono text-foreground">unknown</span>
        )}
        {buildInfo.builtAt && <span>· built {formatBuildTime(buildInfo.builtAt)}</span>}
      </footer>

      {/* EDIT TAG MODAL */}
      {showEditModal && editingTag && (
        <div className="fixed inset-0 bg-black/70 flex items-end lg:items-center justify-center z-50">
          <div className="bg-card border border-border p-6 rounded-t-2xl lg:rounded-lg w-full lg:max-w-sm space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-border pb-2">
              <h3 className="text-lg font-bold text-foreground">Edit Tag</h3>
              <button
                onClick={() => setShowEditModal(false)}
                className="p-1 rounded hover:bg-secondary text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            
            <form onSubmit={handleEditSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-muted-foreground uppercase">Tag Name</label>
                <input
                  type="text"
                  required
                  value={editTagName}
                  onChange={(e) => setEditTagName(e.target.value)}
                  className="mt-1 block w-full rounded bg-secondary border border-border px-3 py-1.5 text-sm text-foreground focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-muted-foreground uppercase">Color</label>
                <input
                  type="color"
                  value={editTagColor}
                  onChange={(e) => setEditTagColor(e.target.value)}
                  className="mt-1 block w-full h-8 rounded bg-secondary border border-border px-1 py-0.5 cursor-pointer"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-muted-foreground uppercase" htmlFor="edit-tag-scope">
                  Use for
                </label>
                <Select
                  id="edit-tag-scope"
                  value={editTagScope}
                  onChange={setEditTagScope}
                  className="mt-1 w-full rounded bg-secondary border border-border px-3 py-1.5 text-sm text-foreground focus:outline-none cursor-pointer"
                  options={TAG_SCOPES.map((scope) => ({ value: scope, label: TAG_SCOPE_LABELS[scope] }))}
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Keeps the tag out of the other picker. Anything already tagged with it stays
                  tagged.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-muted-foreground uppercase" htmlFor="edit-tag-parent">
                  Subtag of
                </label>
                <Select<number>
                  id="edit-tag-parent"
                  value={editTagParent ?? 0}
                  onChange={(v) => setEditTagParent(v || null)}
                  disabled={hasSubtags(editingTag.id)}
                  className="mt-1 w-full rounded bg-secondary border border-border px-3 py-1.5 text-sm text-foreground focus:outline-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
                  options={[
                    { value: 0, label: 'None (top-level)' },
                    ...tagTreeOrder(tagsList)
                      .filter(
                        (t) =>
                          t.id !== editingTag.id &&
                          t.parentId == null &&
                          (!t.isArchived || t.id === editingTag.parentId),
                      )
                      .map((t) => ({ value: t.id, label: t.isArchived ? `${t.name} (archived)` : t.name })),
                  ]}
                />
                {hasSubtags(editingTag.id) && (
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    This tag has subtags, so it can’t be nested itself.
                  </p>
                )}
              </div>

              {editTagError && <p className="text-xs text-red-400 mt-1">{editTagError}</p>}

              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  className="flex-1 py-2 bg-primary hover:bg-muted text-primary-foreground rounded text-sm font-bold cursor-pointer transition"
                >
                  Save Changes
                </button>
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
                  className="px-4 py-2 bg-secondary hover:bg-muted text-foreground rounded text-sm font-semibold cursor-pointer transition"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      </div>
    </div>
  );
}
