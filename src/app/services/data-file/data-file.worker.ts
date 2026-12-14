/// <reference lib="webworker" />

import { DataFileRequest, DataFileWorkerMessage } from './data-file.messages';
import { dataFileErrorMessage, fetchTabFile } from './fetch-tab-file';
import { DataFileError } from './tab-column-parser';

// Downloads and parses the data file off the main thread. The encoded
// columns are transferred back, not copied.

function post(message: DataFileWorkerMessage, transfer: Transferable[] = []) {
  postMessage(message, transfer);
}

addEventListener('message', ({ data }: MessageEvent<DataFileRequest>) => {
  fetchTabFile(
    data.url,
    data.variableIDs,
    ({ loaded, total }) => post({ type: 'progress', loaded, total }),
    { expectedRows: data.expectedRows },
  )
    .then((parsed) =>
      post(
        { type: 'complete', parsed },
        parsed.columns.map((column) => column.codes.buffer as ArrayBuffer),
      ),
    )
    .catch((error: unknown) =>
      post({
        type: 'error',
        message: dataFileErrorMessage(error),
        status: error instanceof DataFileError ? error.status : null,
      }),
    );
});
