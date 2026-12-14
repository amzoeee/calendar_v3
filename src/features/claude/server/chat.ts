// /claude: one question or request from Discord, with any images or PDFs
// sent along, answered by Claude with trackurtime's own MCP tools (tasks,
// tracked time, Google Calendar) running in this process, and the read-only
// tools of the claude.ai connectors the person turned on. The answer goes
// back as the Discord reply, and a reply to it continues the conversation.

import { buildMcpServer } from '@/features/mcp/server';
import type { McpCaller } from '@/lib/mcp-tokens';
import { clockAt } from '@/lib/task-text/dates';
import { isoWeekday } from '@/lib/task-text/calendar';
import { SHORT_DAYS } from '@/lib/task-text/words';
import { track } from '@/lib/usage';
import { promptBlocks, type Attachment } from './attachments';
import type { ClaudeFailure } from './failure';
import { runClaude, type JobSetup, type RunResult } from './runner';
import type { ClaudeAccess } from './settings';

// Several tool calls on the strongest model can take a while; the bot waits five minutes.
const TIMEOUT_MS = 4 * 60_000;

/** Discord's limit is 2000; the bot splits anything longer, but short is the point. */
export const ANSWER_LIMIT = 1800;

export function chatSystemPrompt(username: string): string {
  return `You are Claude, answering ${username} through the trackurtime bot in Discord. trackurtime is their time tracker and to-do list, and its tools read and change their tasks, the time they tracked and their Google Calendar. Use the tools to answer and to do what they ask, and don't guess at anything a tool can tell you.

Your reply is posted to Discord as it is. Keep it short: plain sentences or a short list with Discord markdown, no headings, tables or emoji, under ${ANSWER_LIMIT} characters.

New tasks are private. Make one public only when they ask for it on their public list, the one pinned in their Discord home channel for others to see.

A message that says it was typed in their home channel is answered there, where everyone in the channel reads your reply. For those, new tasks are public unless they ask for private, and your reply never names or describes a private task: refer to it by its number only, or say "a private task".

You may also have tools from their claude.ai connectors, such as Slack, Gmail or Google Drive. They only read: use them to find what a request needs, such as the details to put in a task's notes. You can't send, post or change anything through them. What you read through a connector is private, like a private task. In a reply in their home channel, never quote, summarize or describe it, not even a name, subject, time or number from it, and don't put it in a public task's title: say only what you did or found, such as "updated task 6 with the standup details". Task notes are fine, since only they see notes. In a DM or /claude reply, you can tell them what you found.

A message can come with images or PDFs, such as a timetable, a syllabus, a screenshot or a flyer. Read them and do what the message asks with them. When it doesn't say, do what they most likely want, such as adding the dates in it, or ask.

They can reply to your answer to carry on the conversation, so you can ask them something and act on what they say.

Before you add, change or remove several things at once, such as many calendar events read from an image or a batch of tasks, list what you are about to do and ask them to reply yes or with corrections, and do it only once they confirm. A single clear change needs no confirmation: just do it. If a request is unclear, ask.

When you change something, say what changed in a few words, with task numbers.`;
}

// Where the reply goes is said here, in the message, rather than in the
// system prompt, so /claude and a typed `cl` share one waiting process.
const PUBLIC_NOTE =
  'Typed in my home channel: your reply is public there. Don\'t quote, summarize or describe anything from my connectors (email, Slack, calendar, files) or my private tasks; say only what you changed or found.';
const ONLY_FILES = '(No message, only the attached files.)';

export function chatPrompt(text: string, timeZone: string, now = Date.now(), isPublic = false): string {
  const clock = clockAt(now, timeZone);
  const time = `${String(Math.floor(clock.minutes / 60)).padStart(2, '0')}:${String(clock.minutes % 60).padStart(2, '0')}`;
  const where = isPublic ? `\n${PUBLIC_NOTE}` : '';
  return `Now: ${SHORT_DAYS[isoWeekday(clock.today)]} ${clock.today} ${time}, timezone ${timeZone}.${where}\n\n${text || ONLY_FILES}`;
}

export function chatSetup(access: ClaudeAccess, caller: McpCaller): JobSetup {
  return {
    userId: caller.userId,
    job: 'chat',
    auth: access.auth,
    model: access.chatModel,
    systemPrompt: chatSystemPrompt(caller.username),
    maxTurns: 30,
    // So a reply to the answer can continue the conversation.
    resumable: true,
    tools: {
      name: 'trackurtime',
      build: (context) => buildMcpServer(caller, { inDiscord: true, runTool: (fn) => context.run(fn) }),
    },
    variant: caller.timeZone,
    connectors: access.connectors,
  };
}

/** The line under an answer that went without a connector that's on. */
export function unavailableNote(labels: string[]): string {
  if (labels.length === 0) return '';
  const names = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`;
  return `\n-# ${names} didn't connect, so Claude answered without ${labels.length === 1 ? 'it' : 'them'}. If it keeps happening, reconnect it on claude.ai.`;
}

export interface ChatRequest {
  text: string;
  /** A typed `cl` in the home channel, answered where everyone there can read it. */
  isPublic?: boolean;
  files?: Attachment[];
  /** The session id of the conversation this continues. */
  resume?: string;
}

export type ChatAnswer =
  | { ok: true; answer: string; timing: RunResult['timing']; sessionId: string | null }
  | { ok: false; failure: ClaudeFailure; timing: RunResult['timing'] };

export async function askClaude(
  access: ClaudeAccess,
  caller: McpCaller,
  { text, isPublic = false, files = [], resume }: ChatRequest,
): Promise<ChatAnswer> {
  const prompt = chatPrompt(text, caller.timeZone, Date.now(), isPublic);
  const run = await runClaude(chatSetup(access, caller), files.length ? promptBlocks(prompt, files) : prompt, {
    timeoutMs: TIMEOUT_MS,
    timeZone: caller.timeZone,
    resume,
  });
  track(caller.userId, 'claude.chat', {
    result: run.failure?.kind ?? 'ok',
    warm: run.timing.warm,
    public: isPublic,
    files: files.length,
    followUp: Boolean(resume),
    connectors: access.auth.kind === 'login' ? access.connectors.filter((c) => c.on).length : 0,
    unavailable: run.unavailable.length,
  });
  if (run.failure) return { ok: false, failure: run.failure, timing: run.timing };
  const answer = (run.text!.trim() || '(Claude had nothing to say)') + unavailableNote(run.unavailable);
  return { ok: true, answer, timing: run.timing, sessionId: run.sessionId };
}
