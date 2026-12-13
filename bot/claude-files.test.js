import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const { checkFiles, downloadFiles } = createRequire(import.meta.url)('./claude-files.js');

const MB = 1024 * 1024;
const file = (name, contentType, size = 1000) => ({ name, contentType, size, url: `https://cdn.discordapp.com/attachments/1/2/${name}` });

describe('checkFiles', () => {
  it('takes images and PDFs, by content type or, without one, by extension', () => {
    const out = checkFiles([file('a.png', 'image/png'), file('b.JPG', null), file('c.pdf', 'application/pdf'), file('d.webp', 'image/webp; charset=binary')]);
    expect(out.ok).toBe(true);
    expect(out.files.map((f) => f.mediaType)).toEqual(['image/png', 'image/jpeg', 'application/pdf', 'image/webp']);
    expect(checkFiles([])).toEqual({ ok: true, files: [] });
  });

  it('says why a message with too many, the wrong kind or too big files cannot go', () => {
    expect(checkFiles([1, 2, 3, 4, 5].map((n) => file(`${n}.png`, 'image/png')))).toEqual({
      ok: false,
      why: "Claude takes up to 4 files at a time, that's 5",
    });
    expect(checkFiles([file('notes.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')])).toEqual({
      ok: false,
      why: "Claude can't read `notes.docx`, it takes PNG, JPEG, GIF and WebP images, and PDFs",
    });
    expect(checkFiles([file('IMG_1.heic', 'image/heic')]).why).toMatch(/can't read `IMG_1.heic`/);
    expect(checkFiles([file('big.png', 'image/png', 6.2 * MB)])).toEqual({ ok: false, why: '`big.png` is 6.2 MB, images can be up to 5 MB' });
    expect(checkFiles([file('big.pdf', 'application/pdf', 12 * MB)])).toEqual({ ok: false, why: '`big.pdf` is 12 MB, PDFs can be up to 10 MB' });
    expect(checkFiles([file('a.pdf', 'application/pdf', 9 * MB), file('b.png', 'image/png', 4 * MB), file('c.png', 'image/png', 4 * MB)])).toEqual({
      ok: false,
      why: 'those files are 17 MB together, the limit is 15 MB',
    });
  });
});

describe('downloadFiles', () => {
  const bytes = Buffer.from('png bytes');
  const fetchOk = async () => new Response(bytes, { status: 200 });

  it('hands back base64 with the name and kind', async () => {
    const [checked] = checkFiles([file('a.png', 'image/png', bytes.length)]).files;
    expect(await downloadFiles([checked], fetchOk)).toEqual([{ name: 'a.png', mediaType: 'image/png', data: bytes.toString('base64') }]);
  });

  it('names the file, and nothing in it, when the download fails', async () => {
    const [checked] = checkFiles([file('a.png', 'image/png')]).files;
    await expect(downloadFiles([checked], async () => new Response('secret', { status: 404 }))).rejects.toThrow(
      "couldn't download `a.png` from Discord (HTTP 404)",
    );
    await expect(downloadFiles([checked], async () => new Response(Buffer.alloc(6 * MB)))).rejects.toThrow('`a.png` is bigger than Discord said');
  });
});
