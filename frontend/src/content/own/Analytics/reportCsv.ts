export type CsvCell = string | number | null | undefined;

export interface ReportCsv {
  fileName: string;
  status: 'loading' | 'ready' | 'failed';
  headers: string[];
  rows: CsvCell[][];
}

export function serializeReportCsv(
  headers: ReportCsv['headers'],
  rows: ReportCsv['rows'],
  preferredSeparator?: string
): string {
  const candidateSeparator = preferredSeparator?.[0];
  const separator = candidateSeparator && !/["\r\n\u0000]/u.test(candidateSeparator)
    ? candidateSeparator
    : ',';
  const encode = (cell: CsvCell) => {
    if (typeof cell === 'number') {
      if (!Number.isFinite(cell)) return '';
      const numericValue = String(cell);
      return numericValue.includes(separator) ? '"' + numericValue + '"' : numericValue;
    }
    if (cell == null) return '';
    const safe = /^[\s\uFEFF]*[=+\-@\t\r\n＝＋－＠]/u.test(cell) ? "'" + cell : cell;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  return '\uFEFF' + [headers, ...rows].map((row) => row.map(encode).join(separator)).join('\r\n') + '\r\n';
}
