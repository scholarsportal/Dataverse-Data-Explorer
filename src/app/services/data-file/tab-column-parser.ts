import { ColumnCodes, EncodedColumn, ParsedColumns } from './column-table';

export class DataFileError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'DataFileError';
  }
}

// Dataverse tab subsets quote character values ("01") and may use CRLF
// line endings. Strip both so values match DDI catValu codes exactly.
export function cleanTabField(raw: string): string {
  let value = raw.trim();
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1).replace(/\\"/g, '"');
  }
  return value;
}

const MIN_CAPACITY = 1024;
// The row count hint comes from the DDI. Capping it keeps a wrong hint from
// reserving more memory than the file needs; the arrays still grow.
const MAX_INITIAL_CAPACITY = 1 << 20;

class ColumnBuilder {
  codes: ColumnCodes;
  readonly labels: string[] = [];
  private readonly index = new Map<string, number>();

  constructor(capacity: number) {
    this.codes = new Uint8Array(capacity);
  }

  set(row: number, value: string): void {
    let code = this.index.get(value);
    if (code === undefined) {
      code = this.labels.length;
      this.widenFor(code);
      this.labels.push(value);
      this.index.set(value, code);
    }
    this.codes[row] = code;
  }

  resize(capacity: number): void {
    const larger = new (this.codes.constructor as new (
      length: number,
    ) => ColumnCodes)(capacity);
    larger.set(this.codes);
    this.codes = larger;
  }

  finish(rowCount: number): EncodedColumn {
    // A copy of exactly rowCount codes, so the buffer can be transferred
    // without carrying unused capacity.
    const codes =
      this.codes.length === rowCount
        ? this.codes
        : this.codes.slice(0, rowCount);
    return { codes, labels: this.labels };
  }

  // Codes start as bytes and grow only when a column has more distinct
  // values than the current width can number.
  private widenFor(code: number): void {
    if (this.codes instanceof Uint8Array && code > 0xff) {
      this.codes = Uint16Array.from(this.codes);
    } else if (this.codes instanceof Uint16Array && code > 0xffff) {
      this.codes = Uint32Array.from(this.codes);
    }
  }
}

/**
 * Parses a Dataverse tab file chunk by chunk, so the file never has to exist
 * as one string. Columns are matched to `variableIDs` by position.
 */
export class TabColumnParser {
  private header: string[] | null = null;
  private columns: ColumnBuilder[] = [];
  private rowCount = 0;
  private capacity: number;
  private pending = '';
  // Blank lines are held back: at the end of the file they are dropped,
  // anywhere else they are observations.
  private heldBlankLines = 0;
  private lineNumber = 0;

  constructor(
    private readonly variableIDs: readonly string[],
    expectedRows = 0,
  ) {
    const hint = Number.isFinite(expectedRows) ? Math.floor(expectedRows) : 0;
    this.capacity = Math.min(
      MAX_INITIAL_CAPACITY,
      Math.max(MIN_CAPACITY, hint),
    );
  }

  push(chunk: string): void {
    const text = this.pending + chunk;
    let start = 0;
    let newline = text.indexOf('\n', start);
    while (newline !== -1) {
      this.line(text.slice(start, newline));
      start = newline + 1;
      newline = text.indexOf('\n', start);
    }
    this.pending = text.slice(start);
  }

  finish(): ParsedColumns {
    if (this.pending) {
      this.line(this.pending);
      this.pending = '';
    }
    if (!this.header) {
      throw new DataFileError('The data file is empty.');
    }
    return {
      rowCount: this.rowCount,
      variableIDs: [...this.variableIDs],
      columns: this.columns.map((column) => column.finish(this.rowCount)),
    };
  }

  private line(raw: string): void {
    this.lineNumber++;
    if (raw.trim() === '') {
      // Blank lines before the header are ignored.
      if (this.header) {
        this.heldBlankLines++;
      }
      return;
    }
    if (!this.header) {
      this.readHeader(raw);
      return;
    }
    while (this.heldBlankLines > 0) {
      this.heldBlankLines--;
      this.row('', this.lineNumber - this.heldBlankLines - 1);
    }
    this.row(raw, this.lineNumber);
  }

  private readHeader(raw: string): void {
    const header = raw.split('\t').map(cleanTabField);
    if (header.length !== this.variableIDs.length) {
      throw new DataFileError(
        'The number of keys does not match the number of columns.',
      );
    }
    this.header = header;
    this.columns = header.map(() => new ColumnBuilder(this.capacity));
  }

  private row(raw: string, lineNumber: number): void {
    const values = raw.split('\t');
    if (values.length !== this.columns.length) {
      // Storing a short or long row would shift every later value into the
      // wrong observation, so the file is rejected instead.
      throw new DataFileError(
        `Line ${lineNumber} of the data file has ${values.length} values; ` +
          `expected ${this.columns.length}.`,
      );
    }
    if (this.rowCount === this.capacity) {
      this.capacity *= 2;
      this.columns.forEach((column) => column.resize(this.capacity));
    }
    for (let index = 0; index < values.length; index++) {
      this.columns[index].set(this.rowCount, cleanTabField(values[index]));
    }
    this.rowCount++;
  }
}
