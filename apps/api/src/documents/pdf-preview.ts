import { execFile } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { relative, resolve, isAbsolute, sep } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const maxCacheBytes = 16 * 1024 * 1024;

export interface PdfPreview {
  image: string;
  pages: number;
  fileSize: number;
}

async function renderFirstPage(filename: string, fileSize: number): Promise<PdfPreview> {
  const options = { timeout: 15000, maxBuffer: 1024 * 1024, windowsHide: true };
  const { stdout: info } = await run('pdfinfo', [filename], options);
  const pages = Number(/^Pages:\s+(\d+)/m.exec(info)?.[1]);
  if (!Number.isSafeInteger(pages) || pages < 1) throw new Error('Invalid PDF page count');

  // No output prefix: Poppler writes just the first page to stdout.
  const { stdout } = await run('pdftoppm', [
    '-f', '1', '-l', '1', '-singlefile', '-scale-to', '960',
    '-jpeg', '-jpegopt', 'quality=82', filename,
  ], { ...options, encoding: 'buffer' });
  if (stdout[0] !== 0xff || stdout[1] !== 0xd8) throw new Error('Invalid PDF thumbnail');
  return { image: 'data:image/jpeg;base64,' + stdout.toString('base64'), pages, fileSize };
}

export class PdfPreviewCache {
  private readonly cache = new Map<string, PdfPreview>();
  private readonly pending = new Map<string, Promise<PdfPreview>>();
  private cacheBytes = 0;
  private tail: Promise<void> = Promise.resolve();

  constructor(private readonly uploads: string) {}

  async get(url: string, type: string): Promise<PdfPreview | null> {
    if (!url.startsWith('/files/')) return null;
    try {
      const file = decodeURIComponent(url.split(/[?#]/, 1)[0].slice('/files/'.length));
      if (!/\.pdf$/i.test(file) && !/^(application\/)?pdf$/i.test(type)) return null;
      if (file.includes('\\') || file.split('/').some(part => !part || part === '..' || part === '.')) return null;
      const root = await realpath(this.uploads);
      const filename = await realpath(resolve(root, file));
      const local = relative(root, filename);
      if (isAbsolute(local) || local === '..' || local.startsWith('..' + sep)) return null;

      const source = await stat(filename, { bigint: true });
      if (!source.isFile() || source.size < 5n || source.size > 200n * 1024n * 1024n) return null;
      const key = [filename, source.ino, source.size, source.mtimeNs, source.ctimeNs].join(':');
      const cached = this.cache.get(key);
      if (cached) {
        this.cache.delete(key);
        this.cache.set(key, cached);
        return cached;
      }
      const running = this.pending.get(key);
      if (running) return await running;

      // Limit native renderer memory independently of the number of open albums.
      if (this.pending.size >= 32) return null;
      const job = this.tail.then(() => renderFirstPage(filename, Number(source.size)));
      this.pending.set(key, job);
      this.tail = job.then(() => undefined, () => undefined);
      try {
        const preview = await job;
        this.cache.set(key, preview);
        this.cacheBytes += preview.image.length;
        while (this.cacheBytes > maxCacheBytes) {
          const [oldest, value] = this.cache.entries().next().value;
          this.cache.delete(oldest);
          this.cacheBytes -= value.image.length;
        }
        return preview;
      } finally {
        this.pending.delete(key);
      }
    } catch {
      // A broken, locked or missing PDF must not prevent opening the original.
      return null;
    }
  }
}
