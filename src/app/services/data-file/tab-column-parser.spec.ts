import { columnTable } from './column-table';
import {
  cleanTabField,
  DataFileError,
  TabColumnParser,
} from './tab-column-parser';

// Parses `text` fed in pieces of `chunkSize` characters and returns each
// column's values.
function parse(
  variableIDs: string[],
  text: string,
  chunkSize = text.length || 1,
  expectedRows = 0,
): { [variableID: string]: string[] | undefined } {
  const parser = new TabColumnParser(variableIDs, expectedRows);
  for (let start = 0; start < text.length; start += chunkSize) {
    parser.push(text.slice(start, start + chunkSize));
  }
  const table = columnTable(parser.finish());
  return Object.fromEntries(
    variableIDs.map((variableID) => [variableID, table.column(variableID)]),
  );
}

function parseError(variableIDs: string[], text: string): DataFileError {
  try {
    parse(variableIDs, text);
  } catch (error) {
    if (error instanceof DataFileError) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected the file to be rejected');
}

describe('TabColumnParser', () => {
  describe('tab-value sanitization (issue #197)', () => {
    it('strips surrounding quotes from character values', () => {
      const input = 'CASEID\tPROV\n"000010"\t"01"\n"000011"\t"13"\n';
      const result = parse(['v0', 'v1'], input);
      expect(result['v0']).toEqual(['000010', '000011']);
      expect(result['v1']).toEqual(['01', '13']);
    });

    it('handles CRLF line endings without leaving \\r on the last column', () => {
      const input = 'CASEID\tPROV\r\n"000010"\t"01"\r\n"000011"\t"13"\r\n';
      const result = parse(['v0', 'v1'], input);
      expect(result['v1']).toEqual(['01', '13']);
    });

    it('passes unquoted numeric values through unchanged', () => {
      const input = 'WEIGHTD\tHHTOTINC\n396.9489\t24733\n12.5\t0\n';
      const result = parse(['v0', 'v1'], input);
      expect(result['v0']).toEqual(['396.9489', '12.5']);
      expect(result['v1']).toEqual(['24733', '0']);
    });

    it('unescapes embedded quotes inside quoted values', () => {
      const input = 'NAME\n"a\\"b"\n';
      expect(parse(['v0'], input)['v0']).toEqual(['a"b']);
    });

    it('keeps zero-padded and decimal codes byte for byte', () => {
      const input = 'A\tB\n01\t1.0\n1\t1\n';
      const result = parse(['v0', 'v1'], input);
      expect(result['v0']).toEqual(['01', '1']);
      expect(result['v1']).toEqual(['1.0', '1']);
    });
  });

  describe('chunk boundaries', () => {
    const input =
      'CASEID\tPROV\tWT\r\n"000010"\t"01"\t1.5\r\n"000011"\t"13"\t2\r\n' +
      '"000012"\t"01"\t0.25\r\n';
    const expected = {
      v0: ['000010', '000011', '000012'],
      v1: ['01', '13', '01'],
      v2: ['1.5', '2', '0.25'],
    };

    it('gives the same result however the text is split', () => {
      for (let chunkSize = 1; chunkSize <= input.length; chunkSize++) {
        expect(parse(['v0', 'v1', 'v2'], input, chunkSize))
          .withContext(`chunks of ${chunkSize}`)
          .toEqual(expected);
      }
    });

    it('reads a last line that has no line ending', () => {
      const result = parse(['v0', 'v1'], 'A\tB\n1\t2\n3\t4', 3);
      expect(result['v1']).toEqual(['2', '4']);
    });
  });

  describe('blank lines', () => {
    it('drops blank lines at the end of the file', () => {
      const result = parse(['v0', 'v1'], 'A\tB\n1\t2\n\r\n\n');
      expect(result['v0']).toEqual(['1']);
    });

    it('ignores blank lines before the header', () => {
      const result = parse(['v0', 'v1'], '\n\r\nA\tB\n1\t2\n');
      expect(result['v1']).toEqual(['2']);
    });

    it('keeps an empty value in a one-column file', () => {
      expect(parse(['v0'], 'A\n1\n\n2\n\n')['v0']).toEqual(['1', '', '2']);
    });

    it('rejects a blank line between observations of a wider file', () => {
      const error = parseError(['v0', 'v1'], 'A\tB\n1\t2\n\n3\t4\n');
      expect(error.message).toBe(
        'Line 3 of the data file has 1 values; expected 2.',
      );
    });
  });

  describe('malformed files', () => {
    it('throws when the column count does not match the variables', () => {
      expect(parseError(['v0'], 'A\tB\n1\t2\n').message).toBe(
        'The number of keys does not match the number of columns.',
      );
    });

    it('rejects a row with too few values instead of shifting later rows', () => {
      expect(parseError(['v0', 'v1'], 'A\tB\n1\t2\n3\n5\t6\n').message).toBe(
        'Line 3 of the data file has 1 values; expected 2.',
      );
    });

    it('rejects a row with too many values', () => {
      expect(parseError(['v0', 'v1'], 'A\tB\n1\t2\t3\n').message).toBe(
        'Line 2 of the data file has 3 values; expected 2.',
      );
    });

    it('rejects an empty file', () => {
      expect(parseError(['v0'], '').message).toBe('The data file is empty.');
      expect(parseError(['v0'], '\r\n\n').message).toBe(
        'The data file is empty.',
      );
    });

    it('accepts a file with a header and no observations', () => {
      const parser = new TabColumnParser(['v0', 'v1']);
      parser.push('A\tB\n');
      const parsed = parser.finish();
      expect(parsed.rowCount).toBe(0);
      expect(parsed.columns.map((column) => column.codes.length)).toEqual([
        0, 0,
      ]);
    });
  });

  describe('encoding', () => {
    function rows(values: string[]): string {
      return 'A\n' + values.join('\n') + '\n';
    }

    it('stores a column with few distinct values as bytes', () => {
      const parser = new TabColumnParser(['v0']);
      parser.push(rows(['1', '2', '1', '2']));
      const [column] = parser.finish().columns;
      expect(column.codes).toBeInstanceOf(Uint8Array);
      expect(column.labels).toEqual(['1', '2']);
    });

    it('widens to 16 and 32 bits without changing any value', () => {
      for (const distinct of [256, 257, 65536, 65537]) {
        const values = Array.from({ length: distinct }, (_, i) => `c${i}`);
        values.push('c0', `c${distinct - 1}`);
        const parser = new TabColumnParser(['v0']);
        parser.push(rows(values));
        const parsed = parser.finish();
        const expectedType = distinct <= 256 ? Uint8Array
          : distinct <= 65536 ? Uint16Array
          : Uint32Array;
        expect(parsed.columns[0].codes)
          .withContext(`${distinct} distinct values`)
          .toBeInstanceOf(expectedType);
        expect(columnTable(parsed).column('v0'))
          .withContext(`${distinct} distinct values`)
          .toEqual(values);
      }
    });

    it('grows past its initial capacity', () => {
      const values = Array.from({ length: 5000 }, (_, i) => String(i % 7));
      const parser = new TabColumnParser(['v0'], 10);
      parser.push(rows(values));
      const parsed = parser.finish();
      expect(parsed.rowCount).toBe(5000);
      expect(columnTable(parsed).column('v0')).toEqual(values);
    });

    it('trims unused capacity when the DDI overstates the row count', () => {
      const parser = new TabColumnParser(['v0'], 100000);
      parser.push(rows(['1', '2', '3']));
      expect(parser.finish().columns[0].codes.length).toBe(3);
    });

    it('does not reserve memory for an absurd row count hint', () => {
      expect(() => new TabColumnParser(['v0'], 1e15)).not.toThrow();
      expect(() => new TabColumnParser(['v0'], NaN)).not.toThrow();
      expect(() => new TabColumnParser(['v0'], -5)).not.toThrow();
    });
  });
});

describe('cleanTabField', () => {
  it('leaves a lone quote alone', () => {
    expect(cleanTabField('"')).toBe('"');
  });

  it('trims whitespace before removing quotes', () => {
    expect(cleanTabField(' "01" \r')).toBe('01');
  });
});
