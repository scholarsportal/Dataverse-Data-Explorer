import { columnTable } from './column-table';
import {
  DataFileProgress,
  dataFileErrorMessage,
  fetchTabFile,
  readTabStream,
} from './fetch-tab-file';
import { DataFileError, TabColumnParser } from './tab-column-parser';

function streamOf(
  chunks: Uint8Array[],
  onCancel: () => void = () => undefined,
): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(chunks[index++]);
      } else {
        controller.close();
      }
    },
    cancel: onCancel,
  });
}

function bytesIn(text: string, pieces: number): Uint8Array[] {
  const bytes = new TextEncoder().encode(text);
  const size = Math.ceil(bytes.length / pieces);
  const chunks: Uint8Array[] = [];
  for (let start = 0; start < bytes.length; start += size) {
    chunks.push(bytes.slice(start, start + size));
  }
  return chunks;
}

describe('readTabStream', () => {
  it('decodes a character split across two chunks', async () => {
    const text = 'NAME\n"Montréal"\n"Québec"\n';
    const bytes = new TextEncoder().encode(text);
    const split = text.indexOf('é') + 1; // inside the two-byte é
    const parsed = await readTabStream(
      streamOf([bytes.slice(0, split), bytes.slice(split)]),
      new TabColumnParser(['v1']),
      bytes.length,
      () => undefined,
    );
    expect(columnTable(parsed).column('v1')).toEqual(['Montréal', 'Québec']);
  });

  it('reports progress and finishes at the full size', async () => {
    const text = 'A\n' + '1\n'.repeat(5000);
    const chunks = bytesIn(text, 10);
    const progress: DataFileProgress[] = [];
    await readTabStream(
      streamOf(chunks),
      new TabColumnParser(['v1']),
      text.length,
      (update) => progress.push(update),
    );
    expect(progress.length).toBeGreaterThan(1);
    expect(progress.length).toBeLessThanOrEqual(chunks.length + 1);
    expect(progress[progress.length - 1]).toEqual({
      loaded: text.length,
      total: text.length,
    });
  });

  it('reports the total as unknown once more bytes arrive than announced', async () => {
    const progress: DataFileProgress[] = [];
    await readTabStream(
      streamOf(bytesIn('A\n1\n2\n', 1)),
      new TabColumnParser(['v1']),
      2,
      (update) => progress.push(update),
    );
    expect(progress[progress.length - 1]).toEqual({ loaded: 6, total: null });
  });

  it('stops the download when the file cannot be parsed', async () => {
    const cancel = jasmine.createSpy('cancel');
    // The bad row is in the first chunk; more of the file is still to come.
    const encoder = new TextEncoder();
    const chunks = ['A\tB\n1\n', '2\t3\n', '4\t5\n', '6\t7\n'].map((text) =>
      encoder.encode(text),
    );
    const parsing = readTabStream(
      streamOf(chunks, cancel),
      new TabColumnParser(['v1', 'v2']),
      null,
      () => undefined,
    );
    await expectAsync(parsing).toBeRejectedWithError(DataFileError);
    expect(cancel).toHaveBeenCalled();
  });
});

describe('fetchTabFile', () => {
  it('parses the response body', async () => {
    spyOn(window, 'fetch').and.resolveTo(
      new Response('A\tB\n"01"\t2\n', {
        headers: { 'content-length': '11' },
      }),
    );
    const progress: DataFileProgress[] = [];
    const parsed = await fetchTabFile(
      'https://dv.test/api/access/datafile/1',
      ['v1', 'v2'],
      (update) => progress.push(update),
    );
    expect(columnTable(parsed).column('v1')).toEqual(['01']);
    expect(progress[progress.length - 1]).toEqual({ loaded: 11, total: 11 });
  });

  it('rejects an HTTP error without exposing the URL', async () => {
    spyOn(window, 'fetch').and.resolveTo(
      new Response('Forbidden', { status: 403 }),
    );
    const error = await fetchTabFile(
      'https://dv.test/api/access/datafile/1?token=secret',
      ['v1'],
      () => undefined,
    ).then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toEqual(jasmine.any(DataFileError));
    expect((error as DataFileError).status).toBe(403);
    expect((error as DataFileError).message).toBe(
      'The data file could not be downloaded (HTTP 403).',
    );
  });
});

describe('dataFileErrorMessage', () => {
  it('keeps the message of a data file error', () => {
    expect(dataFileErrorMessage(new DataFileError('Bad row'))).toBe('Bad row');
  });

  it('hides the details of any other error', () => {
    expect(
      dataFileErrorMessage(new TypeError('Failed to fetch https://x?token=a')),
    ).toBe('The data file could not be downloaded.');
  });
});
