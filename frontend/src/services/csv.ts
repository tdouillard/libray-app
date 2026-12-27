/* CSV reading and writing (RFC 4180), for the library's spreadsheet export and for the files people bring from other apps.

   - Reading: the delimiter is "," ";" or tab, taken from the header line (French Excel writes ";"). A BOM is skipped.
   - Writing: a BOM first, so that Excel reads the accents as UTF-8.
   - Formulas: a text cell that starts with = + - @ tab or CR would run as a formula in a spreadsheet, so it gets a leading
     apostrophe on writing. Reading takes that apostrophe off again, so that a round trip gives the same text back. */

export type Delimiter = "," | ";" | "\t";

const DELIMITERS: readonly Delimiter[] = [",", ";", "\t"];
const BOM = "\uFEFF";
/* Characters that start a formula in a spreadsheet, plus the apostrophe itself (so that a text starting with one is kept). */
const GUARDED_START = /^[=+\-@\t\r']/;
/* After the apostrophe that guards a cell, these characters show it was added by writeCell. */
const GUARD_NEXT = /^'[=+\-@\t\r']/;

export interface CsvRecord {
  /** Line where the record starts (1-based). A line break inside a quoted field does not count as a new record. */
  line: number;
  cells: string[];
}

/* Counts the candidate delimiters in the header line, outside quotes. The most frequent wins; comma when none. */
export function detectDelimiter(text: string): Delimiter {
  const counts = new Map<Delimiter, number>(DELIMITERS.map((d) => [d, 0]));
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "\n" || char === "\r")) break;
    else if (!quoted && counts.has(char as Delimiter)) counts.set(char as Delimiter, (counts.get(char as Delimiter) ?? 0) + 1);
  }
  let best: Delimiter = ",";
  for (const d of DELIMITERS) if ((counts.get(d) ?? 0) > (counts.get(best) ?? 0)) best = d;
  return best;
}

/* Undoes writeCell's guard: only an apostrophe that is followed by another guard character is removed. */
function unguard(cell: string): string {
  return GUARD_NEXT.test(cell) ? cell.slice(1) : cell;
}

/* Parses the text into records, with the line where each one starts. Blank lines are skipped. */
export function parseCsvRecords(text: string): CsvRecord[] {
  const input = text.startsWith(BOM) ? text.slice(1) : text;
  const delimiter = detectDelimiter(input);
  const records: CsvRecord[] = [];

  let cells: string[] = [];
  let field = "";
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;

  const endRecord = () => {
    cells.push(field);
    // A record with one empty cell is a blank line.
    if (!(cells.length === 1 && cells[0] === "")) records.push({ line: recordLine, cells: cells.map(unguard) });
    cells = [];
    field = "";
  };

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (inQuotes) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          // A doubled quote is one quote inside the field.
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (char === "\n") line += 1;
        field += char;
      }
    } else if (char === '"' && field === "") {
      // Quotes open a field only at its start; a quote in the middle of a value is kept as it is.
      inQuotes = true;
    } else if (char === delimiter) {
      cells.push(field);
      field = "";
    } else if (char === "\r" || char === "\n") {
      if (char === "\r" && input[i + 1] === "\n") i += 1;
      endRecord();
      line += 1;
      recordLine = line;
    } else {
      field += char;
    }
  }
  // The last record may end without a line break.
  if (field !== "" || cells.length > 0) endRecord();
  return records;
}

/** The cells of every record of the text (see parseCsvRecords). */
export function parseCsv(text: string): string[][] {
  return parseCsvRecords(text).map((record) => record.cells);
}

function writeCell(value: string): string {
  const text = GUARDED_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** RFC 4180 text with CRLF line breaks, comma-separated, with a BOM so that Excel reads the accents. */
export function toCsv(rows: readonly (readonly string[])[]): string {
  return BOM + rows.map((row) => row.map(writeCell).join(",")).join("\r\n") + "\r\n";
}
