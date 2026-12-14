const esc = (v) => {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// columns: [[header, row => value], ...]
export function toCsv(rows, columns) {
  const head = columns.map(([h]) => esc(h)).join(',');
  const body = rows.map((r) => columns.map(([, f]) => esc(f(r))).join(','));
  // BOM so Excel opens UTF-8 correctly
  return '﻿' + [head, ...body].join('\r\n') + '\r\n';
}
