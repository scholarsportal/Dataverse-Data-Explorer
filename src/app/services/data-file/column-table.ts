// A Dataverse data file held column by column. Each column stores one small
// integer code per observation plus the list of distinct values, so a large
// file takes a fraction of the memory of one string per cell.

export type ColumnCodes = Uint8Array | Uint16Array | Uint32Array;

export interface EncodedColumn {
  // codes[row] is an index into labels
  codes: ColumnCodes;
  // The distinct cleaned values of the column, in first-seen order
  labels: string[];
}

export interface ParsedColumns {
  rowCount: number;
  variableIDs: string[];
  columns: EncodedColumn[];
}

/**
 * Read-only view of a data file's observations. It sits in the NgRx store,
 * so it is frozen and keeps its typed arrays in a closure: the store's
 * immutability check cannot freeze a typed array, and devtools would
 * otherwise serialize the whole file.
 */
export interface ColumnTable {
  readonly rowCount: number;
  readonly variableIDs: readonly string[];
  /**
   * The variable's value for every observation, in file order, or undefined
   * when the variable is not in the file. Each call returns a new array.
   */
  column(variableID: string): string[] | undefined;
}

export function columnTable(parsed: ParsedColumns): ColumnTable {
  const { rowCount } = parsed;
  const byID = new Map<string, EncodedColumn>();
  parsed.variableIDs.forEach((variableID, index) => {
    byID.set(variableID, parsed.columns[index]);
  });
  return Object.freeze({
    rowCount,
    variableIDs: Object.freeze([...parsed.variableIDs]),
    column(variableID: string): string[] | undefined {
      const encoded = byID.get(variableID);
      if (!encoded) {
        return undefined;
      }
      const { codes, labels } = encoded;
      const values = new Array<string>(rowCount);
      for (let row = 0; row < rowCount; row++) {
        values[row] = labels[codes[row]];
      }
      return values;
    },
  });
}

/** Builds a table from plain value arrays, for small or hand-made data. */
export function columnTableFromRecord(record: {
  [variableID: string]: string[];
}): ColumnTable {
  const variableIDs = Object.keys(record);
  const rowCount = variableIDs.length ? record[variableIDs[0]].length : 0;
  if (variableIDs.some((id) => record[id].length !== rowCount)) {
    throw new Error('Every column must have the same number of values.');
  }
  return Object.freeze({
    rowCount,
    variableIDs: Object.freeze(variableIDs),
    column(variableID: string): string[] | undefined {
      return Object.prototype.hasOwnProperty.call(record, variableID)
        ? [...record[variableID]]
        : undefined;
    },
  });
}

export const EMPTY_COLUMN_TABLE: ColumnTable = columnTableFromRecord({});
