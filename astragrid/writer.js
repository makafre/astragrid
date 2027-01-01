// This module runs outside the page. Only the requested local library is loaded.
self.onmessage = async ({data, ports}) => {
  const port = ports[0];
  try {
    const {format, columns, rows, repeat} = data;
    const widths = columns.map(column => {
      if (format === 'pdf') column.title = pdfText(column.title);
      return column.title.length;
    });
    for (const row of rows) {
      row.forEach((value, i) => {
        if (format === 'pdf' && value !== null) row[i] = pdfText(value);
        widths[i] = Math.max(widths[i], String(row[i] ?? '').length);
      });
    }
    const blob = format === 'xlsx'
      ? await excel(columns, rows, widths)
      : await pdf(columns, rows, widths, repeat);
    port.postMessage(blob);
  } catch (error) {
    port.postMessage({error: error.message});
  } finally {
    port.close();
  }
};

function excelCell(value, {excelType, excelFormat}) {
  if (value === null) return null;
  if (excelType === 'date') {
    // Excel dates cannot reliably retain MySQL fractional seconds as numeric cells.
    if (/\.\d+$/.test(String(value))) return String(value);
    const iso = String(value).replace(' ', 'T');
    const date = new Date(iso + (iso.length === 10 ? 'T00:00:00Z' : 'Z'));
    if (!Number.isFinite(date.getTime()) || !date.toISOString().startsWith(iso.slice(0, 19))) {
      throw new Error('Invalid Excel date.');
    }
    return {value: date, format: excelFormat || (iso.length === 10 ? 'yyyy-mm-dd' : 'yyyy-mm-dd hh:mm:ss')};
  }
  if (excelType === 'number') {
    const number = Number(value);
    if (!Number.isFinite(number) || String(value).trim() === '') throw new Error('Invalid Excel number.');
    // Preserve long identifiers beyond the spreadsheet's numeric precision.
    if (String(value).replace(/\D/g, '').replace(/^0+/, '').length > 15) return String(value);
    return excelFormat ? {value: number, format: excelFormat} : number;
  }
  return String(value);
}

function pdfText(value) {
  // The built-in Helvetica font uses WinAnsi. Normalize French spacing before measuring the text.
  const text = value.normalize('NFC').replace(/\p{Zs}/gu, ' ');
  if (/[^\r\n\t\x20-\x7e\xa0-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/u.test(text)) {
    throw new Error('unsupported-pdf-text');
  }
  return text;
}

async function excel(columns, rows, widths) {
  let writeExcelFile;
  try {
    ({default: writeExcelFile} = await import('./vendor/xlsx.js'));
  } catch {
    throw new Error('module-load-failed');
  }
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) row[i] = excelCell(row[i], columns[i]);
  }
  rows.unshift(columns.map(c => ({
    value: c.title, fontWeight: 'bold', textColor: '#FFFFFF', backgroundColor: '#274C71',
  })));
  return writeExcelFile(rows, {
    columns: widths.map(width => ({width: Math.max(16, Math.min(65, width + 5))})),
    stickyRowsCount: 1,
  }).toBlob();
}

async function pdf(columns, rows, widths, repeat) {
  let jsPDF, autoTable;
  try {
    ({jsPDF, autoTable} = await import('./vendor/pdf.js'));
  } catch {
    throw new Error('module-load-failed');
  }
  const sizes = widths.map(width => Math.max(76, Math.min(220, width * 5.3 + 15)));
  const total = sizes.reduce((sum, width) => sum + width, 0);
  const margin = 30;
  const doc = new jsPDF({
    orientation: total > 535 ? 'landscape' : 'portrait', unit: 'pt', format: 'a4',
    compress: true, putOnlyUsedFonts: true,
  });
  const available = doc.internal.pageSize.getWidth() - margin * 2;
  const split = total > available;
  const columnStyles = columns.map((column, i) => ({
    halign: column.align || 'center', cellWidth: split ? sizes[i] : sizes[i] * available / total,
  }));
  const options = {
    head: [columns.map(c => c.title)], margin, startY: margin, columnStyles,
    horizontalPageBreak: split, horizontalPageBreakRepeat: repeat,
    showHead: 'everyPage', rowPageBreak: 'avoid',
    styles: {fontSize: 9, cellPadding: 4, textColor: '#233346', halign: 'center'},
    headStyles: {fillColor: '#274C71', textColor: '#FFFFFF', cellPadding: 6},
    alternateRowStyles: {fillColor: '#F1F5FA'},
    didDrawPage: () => {
      const page = doc.internal.pageSize;
      doc.setFontSize(8).setTextColor('#5D6D82');
      doc.text(String(doc.getCurrentPageInfo().pageNumber), page.getWidth() - margin, page.getHeight() - 12, {align: 'right'});
    },
  };
  // Keep AutoTable's temporary cell objects bounded even for a long report.
  const batch = 2000;
  for (let i = 0; i < rows.length; i += batch) {
    if (i) doc.addPage();
    autoTable(doc, {...options, body: rows.slice(i, i + batch)});
    doc.lastAutoTable = null;
  }
  return doc.output('blob');
}
