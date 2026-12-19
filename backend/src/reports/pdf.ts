import PDFDocument from 'pdfkit';
import type { PeriodReport } from './reports.service';

const fmt = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};
const NAVY = '#14264a';

/** Render a daily, weekly or monthly report as a PDF (A4). */
export function renderReportPdf(r: PeriodReport): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `FamilyGuard ${r.kind.toLowerCase()} report`, Author: 'FamilyGuard' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fillColor(NAVY).fontSize(22).text(`${r.kind === 'DAILY' ? 'Daily' : r.kind === 'WEEKLY' ? 'Weekly' : 'Monthly'} screen-time report`, 48);
    doc.fontSize(12).fillColor('#444').text(`${r.childName}  |  ${r.from} to ${r.to}`).moveDown();

    doc.fillColor(NAVY).fontSize(14).text('Summary');
    doc.fontSize(11).fillColor('#222');
    doc.text(`Total: ${fmt(r.totalMs)}`);
    if (r.kind !== 'DAILY') doc.text(`Daily average: ${fmt(r.dailyAverageMs)}   |   Days with activity: ${r.activeDays} of ${r.days.length}`);
    if (r.kind !== 'DAILY' && r.busiestDay && r.busiestDay.totalMs > 0) doc.text(`Busiest day: ${r.busiestDay.date} (${fmt(r.busiestDay.totalMs)})`);
    doc.text(r.changePct === null
      ? `Previous ${r.kind === 'DAILY' ? 'day' : 'period'}: no data to compare.`
      : `Compared with the previous ${r.kind === 'DAILY' ? 'day' : 'period'} (${fmt(r.previous.totalMs)}): ${r.changePct > 0 ? '+' : ''}${r.changePct}%`);
    if (r.deviceLimitDaysExceeded) doc.text(`Days over the daily device limit: ${r.deviceLimitDaysExceeded}`);
    doc.moveDown();

    doc.fillColor(NAVY).fontSize(14).text('Per day');
    const max = Math.max(1, ...r.days.map((d) => d.totalMs));
    for (const d of r.days) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.fontSize(9).fillColor('#222').text(d.date.slice(5), 48, y, { width: 36 });
      doc.rect(90, y + 1, Math.max(1, (d.totalMs / max) * 300), 8).fill(NAVY);
      doc.fillColor('#222').text(fmt(d.totalMs), 400, y, { width: 140 });
      doc.y = y + 13;
    }
    doc.x = 48;
    doc.moveDown();

    if (doc.y > 650) doc.addPage();
    doc.fillColor(NAVY).fontSize(14).text('Most used apps', 48);
    doc.fontSize(10).fillColor('#222');
    if (!r.topApps.length) doc.text('No usage recorded.');
    for (const a of r.topApps) doc.text(`${a.label}${a.category ? ` (${a.category})` : ''} - ${fmt(a.ms)}, ${a.launches} opens`);
    doc.moveDown();

    if (r.byCategory.length) {
      doc.fillColor(NAVY).fontSize(14).text('By category');
      doc.fontSize(10).fillColor('#222');
      for (const c of r.byCategory) doc.text(`${c.category} - ${fmt(c.ms)}`);
    }
    doc.moveDown().fontSize(8).fillColor('#777').text('Usage is measured on the child phone and uploaded when it is online; totals may lag behind real use.');
    doc.end();
  });
}
