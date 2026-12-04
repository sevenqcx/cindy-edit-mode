import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { atomicWriteFile } from './pathGuard.js';

const MAX_ROWS_PER_PAGE = 250;
const MAX_COLS = 50;

export function readSpreadsheet(absPath, { sheetName = null, rowOffset = 0, maxRows = MAX_ROWS_PER_PAGE } = {}) {
  const ext = path.extname(absPath).toLowerCase();
  const buf = fs.readFileSync(absPath);
  const wb = XLSX.read(buf, { type: 'buffer', cellFormula: true, cellDates: true });
  const sheetNames = wb.SheetNames || [];
  if (sheetNames.length === 0) {
    return { format: ext === '.csv' || ext === '.tsv' ? 'csv' : 'xlsx', sheetNames: [], activeSheet: '', totalRows: 0, totalCols: 0, rows: [] };
  }

  const activeSheet = sheetName && sheetNames.includes(sheetName) ? sheetName : sheetNames[0];
  const ws = wb.Sheets[activeSheet];
  const ref = ws['!ref'] || 'A1:A1';
  const range = XLSX.utils.decode_range(ref);
  const totalRows = range.e.r + 1;
  const totalCols = Math.min(range.e.c + 1, MAX_COLS);

  const startRow = Math.max(0, Math.min(rowOffset, totalRows));
  const endRow = Math.min(totalRows, startRow + Math.min(maxRows, MAX_ROWS_PER_PAGE));

  const rows = [];
  for (let r = startRow; r < endRow; r++) {
    const row = [];
    for (let c = 0; c < totalCols; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (!cell) {
        row.push({ v: '', f: null });
      } else {
        const display = cell.w !== undefined ? String(cell.w) : (cell.v !== undefined && cell.v !== null ? String(cell.v) : '');
        row.push({
          v: display,
          f: cell.f ? `=${cell.f}` : null,
          t: cell.t || 's',
        });
      }
    }
    rows.push(row);
  }

  const merges = (ws['!merges'] || []).slice(0, 200).map((m) => ({
    s: m.s,
    e: m.e,
  }));

  return {
    format: ext === '.csv' || ext === '.tsv' ? 'csv' : 'xlsx',
    bytes: buf.length,
    sheetNames,
    activeSheet,
    totalRows,
    totalCols,
    rowOffset: startRow,
    rows,
    merges,
    colsTruncated: range.e.c + 1 > MAX_COLS,
  };
}

export function saveSpreadsheet(absPath, { sheetName, edits = [], appendRows = 0 }) {
  const ext = path.extname(absPath).toLowerCase();
  const buf = fs.readFileSync(absPath);
  const wb = XLSX.read(buf, { type: 'buffer', cellFormula: true });
  const targetSheet = sheetName && wb.SheetNames.includes(sheetName) ? sheetName : wb.SheetNames[0];
  const ws = wb.Sheets[targetSheet];
  const range = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };

  for (const edit of edits) {
    const r = Number(edit.r);
    const c = Number(edit.c);
    if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || c < 0) continue;
    const addr = XLSX.utils.encode_cell({ r, c });
    const raw = String(edit.value ?? '');

    if (raw === '') {
      delete ws[addr];
    } else if (raw.startsWith('=')) {
      ws[addr] = { t: 'n', f: raw.slice(1) };
    } else if (/^-?\d+(\.\d+)?$/.test(raw.trim())) {
      ws[addr] = { t: 'n', v: Number(raw.trim()) };
    } else if (raw.toLowerCase() === 'true' || raw.toLowerCase() === 'false') {
      ws[addr] = { t: 'b', v: raw.toLowerCase() === 'true' };
    } else {
      ws[addr] = { t: 's', v: raw };
    }

    if (r > range.e.r) range.e.r = r;
    if (c > range.e.c) range.e.c = c;
  }

  if (appendRows > 0) {
    range.e.r += Number(appendRows);
  }
  ws['!ref'] = XLSX.utils.encode_range(range);

  if (ext === '.csv' || ext === '.tsv') {
    const sep = ext === '.tsv' ? '\t' : ',';
    const outStr = XLSX.utils.sheet_to_csv(ws, { FS: sep });
    atomicWriteFile(absPath, outStr);
    return { ok: true, bytes: Buffer.byteLength(outStr, 'utf8') };
  }

  const outBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  atomicWriteFile(absPath, outBuf);
  return { ok: true, bytes: outBuf.length };
}
