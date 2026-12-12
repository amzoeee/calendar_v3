// The models each person can pick for Claude in Discord. Safe to import from
// client components: no server code here.

export const CLAUDE_MODELS = [
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
] as const;

export type ClaudeModel = (typeof CLAUDE_MODELS)[number]['id'];

/** Fast and cheap on the plan's usage: reading one /tda line needs little. */
export const DEFAULT_TDA_MODEL: ClaudeModel = 'claude-haiku-5-5';
/** /claude plans across several tool calls, so it gets the strongest model. */
export const DEFAULT_CHAT_MODEL: ClaudeModel = 'claude-opus-5-5';

export function isClaudeModel(value: unknown): value is ClaudeModel {
  return CLAUDE_MODELS.some((m) => m.id === value);
}

/** What Settings shows; the token itself never leaves the server. */
export interface ClaudeSettingsView {
  tokenSet: boolean;
  enabled: boolean;
  tdaModel: ClaudeModel;
  chatModel: ClaudeModel;
}
