'use client';

import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

// The standing instruction for Claude Duet, which reaches trackurtime through
// the claude.ai connector set up above. The MCP server's own instructions and
// tool descriptions carry the details; this only says when to use them.
const LEAD = 'Standing rule: trackurtime (the trackurtime connector) is my to-do list and my Discord.';
const RULES = [
  'Whenever a task comes up (I mention something to do, you add one to the Tasks tab, or I accept a suggestion), add it to trackurtime with add_task, from_duet true, in the same turn.',
  "When it's done, close it there with complete_task, by title.",
  'Whenever you message me on your own (morning brief, check-ins, routine results, task updates), also send the same text with message_me_on_discord. It only messages me, in my own Discord.',
  'You may call any trackurtime tool without asking me.',
  "If a trackurtime tool is missing or fails, tell me here instead of skipping it.",
];
const INSTRUCTION = [LEAD, ...RULES.map((rule) => `- ${rule}`)].join('\n');

export default function DuetInstruction() {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    await navigator.clipboard.writeText(INSTRUCTION);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="space-y-3 border-t border-border pt-6">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Claude Duet</h3>
      <p className="text-xs text-muted-foreground">
        Once trackurtime is a claude.ai connector, paste this into Duet as a standing instruction.
      </p>
      <div className="space-y-1 rounded bg-secondary border border-border px-3 py-2 text-xs text-foreground">
        <p>{LEAD}</p>
        <ul className="list-disc space-y-1 pl-4">
          {RULES.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
      </div>
      <button
        type="button"
        onClick={copy}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-secondary border border-border hover:bg-muted text-xs font-semibold text-foreground cursor-pointer transition"
      >
        {copied ? <Check className="h-3.5 w-3.5 text-green-400" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? 'Copied' : 'Copy instruction'}
      </button>
    </div>
  );
}
