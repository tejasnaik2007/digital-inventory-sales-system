import PDFDocument from 'pdfkit';

export function renderPdf({ title, subtitle, summary = [], headers = [], rows = [] }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fillColor('#4F8CFF').fontSize(11).text('AURION');
    doc.fillColor('#0f172a').fontSize(20).text(title);
    if (subtitle) {
      doc.moveDown(0.2).fillColor('#64748b').fontSize(10).text(subtitle);
    }
    doc.moveDown(0.6).fillColor('#0f172a');
    for (const [label, value] of summary) {
      doc.fontSize(10).text(`${label}: ${value}`);
    }
    if (headers.length) {
      doc.moveDown(0.8);
      doc.fontSize(9).fillColor('#334155').text(headers.join('   '));
      doc.moveDown(0.2);
      doc.strokeColor('#e2e8f0').moveTo(48, doc.y).lineTo(547, doc.y).stroke();
      doc.moveDown(0.4);
      for (const row of rows) {
        if (doc.y > 760) doc.addPage();
        doc.fillColor('#0f172a').fontSize(9).text(row.map((cell) => String(cell ?? '')).join('   '));
      }
    }
    doc.end();
  });
}

export function sendPdf(res, buffer, filename) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buffer);
}
