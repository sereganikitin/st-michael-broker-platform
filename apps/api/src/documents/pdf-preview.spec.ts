import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NotFoundException } from '@nestjs/common';
import { DocumentsService } from './documents.service';
import { PdfPreviewCache } from './pdf-preview';

jest.mock('node:child_process', () => ({ ...jest.requireActual('node:child_process'), execFile: jest.fn() }));

describe('PDF previews', () => {
  const name = 'Обложка 1.PDF';
  const url = '/files/' + encodeURIComponent(name);
  const run = execFile as unknown as jest.Mock;
  let root: string;
  let cache: PdfPreviewCache;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'material-pdf-'));
    await writeFile(join(root, name), '%PDF-1');
    cache = new PdfPreviewCache(root);
    run.mockReset().mockImplementation((tool, args, options, done) => {
      done(null, { stdout: tool === 'pdfinfo' ? 'Title: ABC\nPages: 12\n' : Buffer.from([255, 216, 255, 217]) });
    });
  });
  afterEach(async () => { await rm(root, { force: true, recursive: true }); });

  it('renders only the first page, shares work, and invalidates a replaced source', async () => {
    const [first, second] = await Promise.all([cache.get(url, 'PDF'), cache.get(url + '?v=1', 'FILE')]);
    expect(first).toEqual({ image: 'data:image/jpeg;base64,/9j/2Q==', pages: 12, fileSize: 6 });
    expect(second).toBe(first);
    expect(await cache.get(url, 'PDF')).toBe(first);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1][0]).toBe('pdftoppm');
    expect(run.mock.calls[1][1].slice(0, 5)).toEqual(['-f', '1', '-l', '1', '-singlefile']);
    await writeFile(join(root, name), '%PDF-2.0');
    expect((await cache.get(url, 'PDF'))?.fileSize).toBe(8);
    expect(run).toHaveBeenCalledTimes(4);
  });

  it('does not open remote URLs, unsafe paths, missing files or non-PDFs', async () => {
    await writeFile(join(root, 'test.txt'), 'not a pdf');
    for (const input of ['https://example.test/a.pdf', '/files/%2E%2E/a.pdf', '/files/..%5Ca.pdf',
      '/files/missing.pdf', '/files/%ZZ.pdf', '/files/test.txt']) {
      expect(await cache.get(input, 'FILE')).toBeNull();
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('continues serving previews after a renderer failure', async () => {
    run.mockImplementationOnce((tool, args, options, done) => done(new Error('Invalid PDF')));
    expect(await cache.get(url, 'PDF')).toBeNull();
    expect((await cache.get(url, 'PDF'))?.pages).toBe(12);
  });

  it('checks document visibility before consulting the cache on each request', async () => {
    const findFirst = jest.fn().mockResolvedValueOnce({ fileUrl: url, type: 'PDF' })
      .mockResolvedValueOnce(null).mockResolvedValueOnce({ fileUrl: url, type: 'PDF' });
    const service = new DocumentsService({ document: { findFirst } } as any);
    const get = jest.spyOn(PdfPreviewCache.prototype, 'get').mockResolvedValue({ image: 'jpeg', pages: 1, fileSize: 6 });
    try {
      await service.getPdfPreview('one', true);
      await expect(service.getPdfPreview('one', true)).rejects.toThrow(NotFoundException);
      expect(get).toHaveBeenCalledTimes(1);
      expect(findFirst.mock.calls[1][0].where).toEqual({ id: 'one', isPublic: true });
      await service.getPdfPreview('one', false);
      expect(findFirst.mock.calls[2][0].where).toEqual({ id: 'one' });
    } finally { get.mockRestore(); }
  });
});
