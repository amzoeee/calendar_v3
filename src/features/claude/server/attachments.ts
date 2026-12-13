// Images and PDFs sent with a /claude or `cl` message, as the Messages API
// content blocks Claude reads them from. The bot downloads them from Discord
// and checks them first, with replies a person can act on; this is the same
// check again at the app's edge, so nothing larger or of another kind ever
// reaches Claude.

import type { PromptBlocks } from './runner';

/** The kinds Claude reads: the Messages API's image types, and PDF. */
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export const PDF_TYPE = 'application/pdf';

// The Messages API takes images up to 5 MB, and a whole request up to 32 MB
// after base64, which a follow-up repeats the earlier files in.
export const MAX_FILES = 4;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_PDF_BYTES = 10 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 15 * 1024 * 1024;

export interface Attachment {
  name: string;
  mediaType: string;
  /** Base64. */
  data: string;
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const decodedBytes = (b64: string) => Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);

/** The attachments in a request body, or why they were turned down. */
export function readAttachments(value: unknown): { ok: true; files: Attachment[] } | { ok: false; error: string } {
  if (value === undefined || value === null) return { ok: true, files: [] };
  if (!Array.isArray(value)) return { ok: false, error: 'files must be a list' };
  if (value.length > MAX_FILES) return { ok: false, error: `at most ${MAX_FILES} files` };
  const files: Attachment[] = [];
  let total = 0;
  for (const item of value) {
    const { name, mediaType, data } = (item ?? {}) as Record<string, unknown>;
    if (typeof name !== 'string' || typeof mediaType !== 'string' || typeof data !== 'string' || !BASE64.test(data)) {
      return { ok: false, error: 'each file needs a name, a mediaType and base64 data' };
    }
    const isImage = (IMAGE_TYPES as readonly string[]).includes(mediaType);
    if (!isImage && mediaType !== PDF_TYPE) return { ok: false, error: `${name}: Claude can't read ${mediaType}` };
    const bytes = decodedBytes(data);
    if (bytes > (isImage ? MAX_IMAGE_BYTES : MAX_PDF_BYTES)) return { ok: false, error: `${name} is too big` };
    total += bytes;
    files.push({ name, mediaType, data });
  }
  if (total > MAX_TOTAL_BYTES) return { ok: false, error: 'the files are too big together' };
  return { ok: true, files };
}

/** The message as content blocks: the text, then each file. */
export function promptBlocks(text: string, files: Attachment[]): PromptBlocks {
  const blocks: PromptBlocks = [{ type: 'text', text }];
  for (const file of files) {
    if (file.mediaType === PDF_TYPE) {
      blocks.push({ type: 'document', title: file.name, source: { type: 'base64', media_type: PDF_TYPE, data: file.data } });
    } else {
      blocks.push({
        type: 'image',
        source: { type: 'base64', media_type: file.mediaType as (typeof IMAGE_TYPES)[number], data: file.data },
      });
    }
  }
  return blocks;
}
