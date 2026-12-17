/** `'Sales Table'[Region]` — quotes the table and escapes quotes/brackets the DAX way. */
export function daxColumnRef(table: string, column: string): string {
  return `'${table.replaceAll("'", "''")}'[${column.replaceAll(']', ']]')}]`;
}

export function daxMeasureRef(measure: string): string {
  return `[${measure.replaceAll(']', ']]')}]`;
}

/** A small SUMMARIZECOLUMNS template, filled with the last picked column and measure. */
export function starterQuery(column?: { table: string; name: string } | null, measure?: string | null): string {
  const columnRef = column ? daxColumnRef(column.table, column.name) : "'Table'[Column]";
  const measureName = measure ?? 'Measure';
  return [
    'EVALUATE',
    '  SUMMARIZECOLUMNS(',
    `    ${columnRef},`,
    `    "${measureName.replaceAll('"', '""')}", ${daxMeasureRef(measureName)}`,
    '  )',
  ].join('\n');
}

/** Inserts text into a string at a selection, returning the new text and caret position. */
export function insertAt(text: string, insert: string, start: number, end = start): { text: string; caret: number } {
  const from = Math.max(0, Math.min(start, text.length));
  const to = Math.max(from, Math.min(end, text.length));
  return { text: text.slice(0, from) + insert + text.slice(to), caret: from + insert.length };
}

export type CaseField = 'prompt' | 'variants' | 'dax' | 'measures' | 'runs' | 'tolerance' | 'threshold';

/** Which editor field a validation message belongs to, so the error shows next to it. */
export function fieldOfCaseError(message: string): CaseField | null {
  const text = message.toLowerCase();
  if (text.includes('dax')) return 'dax';
  if (text.includes('question')) return 'prompt';
  if (text.includes('wording')) return 'variants';
  if (text.includes('measure')) return 'measures';
  if (text.startsWith('runs')) return 'runs';
  if (text.startsWith('tolerance')) return 'tolerance';
  if (text.includes('threshold')) return 'threshold';
  return null;
}
