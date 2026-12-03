// Excel import/export via SheetJS (loaded globally as XLSX from index.html).
import { fmt } from './shared/dates.js';

function lib() {
  if (!window.XLSX) throw new Error('Excel library is still loading – try again in a moment.');
  return window.XLSX;
}

/** sheets: [{ name, rows: [{col: value}] }] or a single rows array */
export function exportExcel(filename, sheets) {
  const X = lib();
  const wb = X.utils.book_new();
  const list = Array.isArray(sheets) && sheets.length && sheets[0].rows ? sheets : [{ name: 'Data', rows: sheets }];
  for (const s of list) {
    const ws = X.utils.json_to_sheet(s.rows.length ? s.rows : [{ Note: 'No rows' }]);
    const keys = Object.keys(s.rows[0] || { Note: '' });
    ws['!cols'] = keys.map(k => ({ wch: Math.min(60, Math.max(k.length + 2, ...s.rows.slice(0, 200).map(r => String(r[k] ?? '').length + 1))) }));
    X.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
  }
  X.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

/** Read the first sheet of an uploaded file into objects keyed by header. */
export async function readExcel(file) {
  const X = lib();
  const buf = await file.arrayBuffer();
  const wb = X.read(buf, { type: 'array', cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return X.utils.sheet_to_json(ws, { defval: '', raw: false, dateNF: 'yyyy-mm-dd' });
}

export const xDate = d => (d ? fmt(d) : '');
