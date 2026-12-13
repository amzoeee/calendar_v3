// /claude: one question or request from Discord, with any images or PDFs
// sent along, answered by Claude with trackurtime's own MCP tools (tasks,
// tracked time, Google Calendar) running in this process. The answer goes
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

Your reply is posted to Discord as it is. Keep it short: plain sentences or a short list with Discord markdown, no headings or tables, under ${ANSWER_LIMIT} characters.

New tasks are private. Make one public only when they ask for it on their public list, the one pinned in their Discord home channel for others to see.

A message that says it was typed in their home channel is answered there, where everyone in the channel reads your reply. For those, new tasks are public unless they ask for private, and your reply never names or describes a private task: refer to it by its number only, or say "a private task".

A message can come with images or PDFs, such as a timetable, a syllabus, a screenshot or a flyer. Read them and do what the message asks with them. When it doesn't say, do what they most likely want, such as adding the dates in it, or ask.

They can reply to your answer to carry on the conversation, so you can ask them something and act on what they say.

Before you add, change or remove several things at once, such as many calendar events read from an image or a batch of tasks, list what you are about to do and ask them to reply yes or with corrections, and do it only once they confirm. A single clear change needs no confirmation: just do it. If a request is unclear, ask.

When you change something, say what changed in a few words, with task numbers.`;
}

// Where the reply goes is said here, in the message, rather than in the
// system prompt, so /claude and a typed `cl` share one waiting process.
const PUBLIC_NOTE = 'Typed in my home channel: your reply is public there.';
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
    token: access.token,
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
  };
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
  });
  if (run.failure) return { ok: false, failure: run.failure, timing: run.timing };
  return { ok: true, answer: run.text!.trim() || '(Claude had nothing to say)', timing: run.timing, sessionId: run.sessionId };
}
