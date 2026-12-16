import {
  columnTable,
  columnTableFromRecord,
  EMPTY_COLUMN_TABLE,
} from './column-table';

describe('columnTable', () => {
  const table = columnTable({
    rowCount: 3,
    variableIDs: ['v1', 'v2'],
    columns: [
      { codes: Uint8Array.from([0, 1, 0]), labels: ['01', '02'] },
      { codes: Uint16Array.from([2, 1, 0]), labels: ['a', 'b', 'c'] },
    ],
  });

  it('decodes each observation in file order', () => {
    expect(table.rowCount).toBe(3);
    expect(table.variableIDs).toEqual(['v1', 'v2']);
    expect(table.column('v1')).toEqual(['01', '02', '01']);
    expect(table.column('v2')).toEqual(['c', 'b', 'a']);
  });

  it('returns undefined for a variable that is not in the file', () => {
    expect(table.column('v3')).toBeUndefined();
  });

  it('returns a new array each time, so callers cannot change the data', () => {
    const first = table.column('v1')!;
    first[0] = 'changed';
    expect(table.column('v1')).toEqual(['01', '02', '01']);
  });

  // The NgRx immutability check freezes everything in the store, and
  // Object.freeze throws on a typed array that has elements.
  it('can be deep-frozen by the store', () => {
    const ownValues = Object.getOwnPropertyNames(table).map(
      (name) => (table as unknown as Record<string, unknown>)[name],
    );
    expect(ownValues.some((value) => ArrayBuffer.isView(value))).toBe(false);
    expect(Object.isFrozen(table)).toBe(true);
    expect(Object.isFrozen(table.variableIDs)).toBe(true);
  });
});

describe('columnTableFromRecord', () => {
  it('reads plain value arrays', () => {
    const table = columnTableFromRecord({ v1: ['1', '2'], v2: ['x', 'y'] });
    expect(table.rowCount).toBe(2);
    expect(table.column('v2')).toEqual(['x', 'y']);
    expect(table.column('toString')).toBeUndefined();
  });

  it('rejects columns of different lengths', () => {
    expect(() => columnTableFromRecord({ v1: ['1'], v2: [] })).toThrowError(
      'Every column must have the same number of values.',
    );
  });

  it('has an empty table to start from', () => {
    expect(EMPTY_COLUMN_TABLE.rowCount).toBe(0);
    expect(EMPTY_COLUMN_TABLE.column('v1')).toBeUndefined();
  });
});
