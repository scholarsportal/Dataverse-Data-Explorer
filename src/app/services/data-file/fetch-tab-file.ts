import { ParsedColumns } from './column-table';
import { DataFileError, TabColumnParser } from './tab-column-parser';

export interface DataFileProgress {
  loaded: number;
  // null when the server does not say how large the file is
  total: number | null;
}

// Progress is reported at most this often, so a large download does not
// flood the store with actions.
const PROGRESS_STEP_FRACTION = 0.01;
const PROGRESS_STEP_BYTES = 1024 * 1024;

export function readTabStream(
  body: ReadableStream<Uint8Array>,
  parser: TabColumnParser,
  total: number | null,
  onProgress: (progress: DataFileProgress) => void,
): Promise<ParsedColumns> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  const step =
    total !== null
      ? Math.max(1, Math.floor(total * PROGRESS_STEP_FRACTION))
      : PROGRESS_STEP_BYTES;
  let loaded = 0;
  let reported = 0;

  const read = (): Promise<ParsedColumns> =>
    reader.read().then(({ done, value }) => {
      if (done) {
        parser.push(decoder.decode());
        const parsed = parser.finish();
        onProgress({ loaded, total: knownTotal(total, loaded) });
        return parsed;
      }
      loaded += value.byteLength;
      parser.push(decoder.decode(value, { stream: true }));
      if (loaded - reported >= step) {
        reported = loaded;
        onProgress({ loaded, total: knownTotal(total, loaded) });
      }
      return read();
    });

  return read().catch((error: unknown) => {
    // Stop the download; the reason it failed is the error passed on.
    reader.cancel().catch(() => undefined);
    throw error;
  });
}

// A compressed response reports its compressed length, which the decoded
// byte count overtakes. The total is then unknown rather than wrong.
function knownTotal(total: number | null, loaded: number): number | null {
  return total !== null && loaded <= total ? total : null;
}

function contentLength(response: Response): number | null {
  const header = response.headers.get('content-length');
  const length = header === null ? NaN : Number(header);
  return Number.isSafeInteger(length) && length > 0 ? length : null;
}

/**
 * Downloads a Dataverse tab file and parses it as it arrives. The file is
 * never held as a single string, so its size is limited by memory for the
 * encoded columns rather than by the browser's maximum string length.
 */
export function fetchTabFile(
  url: string,
  variableIDs: readonly string[],
  onProgress: (progress: DataFileProgress) => void,
  options: { signal?: AbortSignal; expectedRows?: number } = {},
): Promise<ParsedColumns> {
  return fetch(url, { signal: options.signal }).then((response) => {
    if (!response.ok) {
      throw new DataFileError(
        `The data file could not be downloaded (HTTP ${response.status}).`,
        response.status,
      );
    }
    if (!response.body) {
      throw new DataFileError('The data file could not be read.');
    }
    const parser = new TabColumnParser(variableIDs, options.expectedRows);
    return readTabStream(
      response.body,
      parser,
      contentLength(response),
      onProgress,
    );
  });
}

/** A message safe to show to the user; never a URL or a stack trace. */
export function dataFileErrorMessage(error: unknown): string {
  if (error instanceof DataFileError) {
    return error.message;
  }
  return 'The data file could not be downloaded.';
}
