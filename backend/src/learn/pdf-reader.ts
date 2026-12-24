import { BadRequestException } from '@nestjs/common';

export const PDF_READER = 'PDF_READER';
export const MAX_PDF_BYTES = 10_000_000;
export const MAX_PDF_PAGES = 200;

/** The text of each page. Behind a token so tests can stand in for the library. */
export type PdfReader = (file: Buffer) => Promise<string[]>;

interface Unpdf {
  getDocumentProxy(data: Uint8Array): Promise<{ numPages: number; loadingTask: { destroy(): Promise<void> } }>;
  extractText(doc: unknown, options: { mergePages: false }): Promise<{ text: string[] }>;
}

export const readPdf: PdfReader = async (file) => {
  // loaded on first use; the package is an ES module, which Node 22.12 and later can load from here
  const name: string = 'unpdf';
  const { getDocumentProxy, extractText } = (await import(name)) as Unpdf;
  let doc: Awaited<ReturnType<Unpdf['getDocumentProxy']>>;
  try { doc = await getDocumentProxy(new Uint8Array(file)); } catch { throw new BadRequestException('This PDF could not be opened. Is it damaged or password protected?'); }
  try {
    if (doc.numPages > MAX_PDF_PAGES) throw new BadRequestException(`A PDF of at most ${MAX_PDF_PAGES} pages, please. Split a long book into chapters.`);
    return (await extractText(doc, { mergePages: false })).text;
  } finally { await doc.loadingTask.destroy().catch(() => {}); }
};

/** Page numbers are the PDF's own page positions, which can differ from the numbers printed in a book. */
export const pagesToDocument = (pages: string[]) =>
  pages.map((text, i) => ({ n: i + 1, text: text.trim() })).filter((p) => p.text).map((p) => `[page ${p.n}]\n${p.text}`).join('\n');
