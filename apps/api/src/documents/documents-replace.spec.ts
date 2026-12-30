import * as fs from 'fs/promises';
import { COOPERATION_TERMS } from '@st-michael/shared';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { DocumentsService } from './documents.service';

jest.mock('fs/promises', () => ({ mkdir: jest.fn(), readFile: jest.fn(), writeFile: jest.fn(), unlink: jest.fn() }));

describe('document replacement', () => {
  const doc = { id: 'existing', category: 'cooperation', name: 'Условия', description: '[landing-rewards-button]', fileUrl: COOPERATION_TERMS.sourceUrl };
  const upload = (buffer: Buffer) => ({ originalname: 'next.pdf', buffer }) as Express.Multer.File;
  const changed = upload(Buffer.from('%PDF-1.7 changed'));
  function setup(count = 1) {
    const document = { findUnique: jest.fn().mockResolvedValue(doc), updateMany: jest.fn().mockResolvedValue({ count }) };
    return { document, service: new DocumentsService({ document } as any) };
  }
  beforeEach(() => jest.clearAllMocks());
  it('updates the same row and leaves its visibility, placement and marker intact', async () => {
    const { document, service } = setup();
    const result = await service.replaceFile(doc.id, changed, doc.fileUrl, 'Новые условия');
    expect(result.matchesTerms).toBe(false);
    expect(document.updateMany).toHaveBeenCalledWith({ where: { id: doc.id, fileUrl: doc.fileUrl, name: doc.name },
      data: { name: 'Новые условия', fileUrl: result.fileUrl, fileSize: changed.buffer.length } });
    expect(fs.writeFile).toHaveBeenCalledTimes(1);
    expect(fs.unlink).not.toHaveBeenCalled();
  });
  it('discards the losing file after a concurrent replacement', async () => {
    const { service } = setup(0);
    await expect(service.replaceFile(doc.id, changed, doc.fileUrl)).rejects.toThrow('уже обновлён');
    expect(fs.unlink).toHaveBeenCalledWith((fs.writeFile as jest.Mock).mock.calls[0][0]);
  });
  it('rejects a wrong file before creating a new version', async () => {
    await expect(setup().service.replaceFile(doc.id, upload(Buffer.from('html')), doc.fileUrl)).rejects.toThrow('PDF');
    expect(fs.writeFile).not.toHaveBeenCalled();
  });
  it('preserves the approved URL when the same conditions are uploaded again', async () => {
    const pdf = readFileSync(resolve(__dirname, '../../../../assets/cooperation/cooperation-terms-2027-03-31.pdf'));
    (fs.readFile as jest.Mock).mockResolvedValue(pdf);
    const result = await setup().service.replaceFile(doc.id, upload(pdf), doc.fileUrl);
    expect(result).toMatchObject({ matchesTerms: true, fileUrl: doc.fileUrl });
    expect(fs.writeFile).not.toHaveBeenCalled();
  });
});
