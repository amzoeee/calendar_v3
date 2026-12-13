// Images and PDFs sent to Claude with /claude, a typed `cl` or a follow-up:
// which attachments Claude can read, within what limits, and fetching them
// from Discord's CDN to hand to the app. The bytes are never logged.

// What the Messages API reads: its image types, and PDF. The app checks the
// same limits again.
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const PDF_TYPE = 'application/pdf';
const MB = 1024 * 1024;
const MAX_FILES = 4;
const MAX_IMAGE_BYTES = 5 * MB;
const MAX_PDF_BYTES = 10 * MB;
const MAX_TOTAL_BYTES = 15 * MB;
const DOWNLOAD_TIMEOUT_MS = 30_000;

// For an attachment Discord sent without a content type.
const BY_EXTENSION = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: PDF_TYPE };

const KINDS = 'PNG, JPEG, GIF and WebP images, and PDFs';

function mediaTypeOf(attachment) {
  const declared = String(attachment.contentType ?? '').split(';')[0].trim().toLowerCase();
  if (declared) return declared;
  const extension = /\.([a-z0-9]+)$/i.exec(attachment.name ?? '')?.[1]?.toLowerCase();
  return BY_EXTENSION[extension] ?? '';
}

const megabytes = (bytes) => `${(bytes / MB).toFixed(1).replace(/\.0$/, '')} MB`;
const limitOf = (mediaType) => (mediaType === PDF_TYPE ? MAX_PDF_BYTES : MAX_IMAGE_BYTES);

/**
 * The attachments Claude will get, or why the message can't go: too many,
 * a kind Claude can't read, or too big. Takes discord.js Attachments (or
 * anything with name, contentType, size and url).
 */
function checkFiles(attachments) {
  const list = [...attachments];
  if (list.length > MAX_FILES) return { ok: false, why: `Claude takes up to ${MAX_FILES} files at a time, that's ${list.length}` };
  const files = [];
  let total = 0;
  for (const attachment of list) {
    const mediaType = mediaTypeOf(attachment);
    const name = attachment.name ?? 'file';
    if (!IMAGE_TYPES.includes(mediaType) && mediaType !== PDF_TYPE) {
      return { ok: false, why: `Claude can't read \`${name}\`, it takes ${KINDS}` };
    }
    if (attachment.size > limitOf(mediaType)) {
      const kind = mediaType === PDF_TYPE ? 'PDFs' : 'images';
      return { ok: false, why: `\`${name}\` is ${megabytes(attachment.size)}, ${kind} can be up to ${megabytes(limitOf(mediaType))}` };
    }
    total += attachment.size;
    files.push({ name, mediaType, size: attachment.size, url: attachment.url });
  }
  if (total > MAX_TOTAL_BYTES) {
    return { ok: false, why: `those files are ${megabytes(total)} together, the limit is ${megabytes(MAX_TOTAL_BYTES)}` };
  }
  return { ok: true, files };
}

/**
 * Downloads checked files as base64, for the app. Throws an Error that names
 * the file and says nothing of its contents.
 */
async function downloadFiles(files, fetchImpl = fetch) {
  const out = [];
  for (const file of files) {
    let bytes;
    try {
      const response = await fetchImpl(file.url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      bytes = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      throw new Error(`couldn't download \`${file.name}\` from Discord (${error.name === 'TimeoutError' ? 'timed out' : error.message})`);
    }
    // The size Discord reported is checked before; this is what arrived.
    if (bytes.length > limitOf(file.mediaType)) throw new Error(`\`${file.name}\` is bigger than Discord said`);
    out.push({ name: file.name, mediaType: file.mediaType, data: bytes.toString('base64') });
  }
  return out;
}

module.exports = { MAX_FILES, checkFiles, downloadFiles };
