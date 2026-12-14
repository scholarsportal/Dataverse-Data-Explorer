import { Injectable } from '@angular/core';
import { Observable, Subscriber } from 'rxjs';
import { ColumnTable, columnTable } from './column-table';
import { DataFileRequest, DataFileWorkerMessage } from './data-file.messages';
import { dataFileErrorMessage, fetchTabFile } from './fetch-tab-file';
import { DataFileError } from './tab-column-parser';

export type DataFileEvent =
  | { type: 'progress'; loaded: number; total: number | null }
  | { type: 'complete'; table: ColumnTable };

@Injectable({
  providedIn: 'root',
})
export class DataFileService {
  /**
   * Downloads and parses a Dataverse tab file, reporting progress, then
   * emits the parsed table and completes. Columns are matched to
   * `variableIDs` by position. Unsubscribing cancels the download.
   */
  load(
    url: string,
    variableIDs: string[],
    expectedRows?: number,
  ): Observable<DataFileEvent> {
    const request: DataFileRequest = { url, variableIDs, expectedRows };
    return new Observable<DataFileEvent>((subscriber) => {
      const worker = this.createWorker();
      return worker
        ? this.loadInWorker(worker, request, subscriber)
        : this.loadOnMainThread(request, subscriber);
    });
  }

  // Overridable so tests can force the main-thread path.
  protected createWorker(): Worker | null {
    if (typeof Worker === 'undefined') {
      return null;
    }
    try {
      return new Worker(new URL('./data-file.worker', import.meta.url), {
        type: 'module',
      });
    } catch {
      return null;
    }
  }

  private loadInWorker(
    worker: Worker,
    request: DataFileRequest,
    subscriber: Subscriber<DataFileEvent>,
  ): () => void {
    let heardFromWorker = false;
    let teardown = (): void => worker.terminate();
    worker.onmessage = ({ data }: MessageEvent<DataFileWorkerMessage>) => {
      heardFromWorker = true;
      if (data.type === 'progress') {
        subscriber.next(data);
      } else if (data.type === 'complete') {
        subscriber.next({ type: 'complete', table: columnTable(data.parsed) });
        subscriber.complete();
      } else {
        subscriber.error(new DataFileError(data.message, data.status));
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      worker.terminate();
      if (heardFromWorker) {
        subscriber.error(new DataFileError('The data file could not be read.'));
        return;
      }
      // The worker never started, for example because its script was
      // blocked. Parse on the main thread instead.
      teardown = this.loadOnMainThread(request, subscriber);
    };
    worker.postMessage(request);
    return () => teardown();
  }

  private loadOnMainThread(
    request: DataFileRequest,
    subscriber: Subscriber<DataFileEvent>,
  ): () => void {
    const controller = new AbortController();
    fetchTabFile(
      request.url,
      request.variableIDs,
      ({ loaded, total }) =>
        subscriber.next({ type: 'progress', loaded, total }),
      { signal: controller.signal, expectedRows: request.expectedRows },
    )
      .then((parsed) => {
        subscriber.next({ type: 'complete', table: columnTable(parsed) });
        subscriber.complete();
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          subscriber.error(
            new DataFileError(
              dataFileErrorMessage(error),
              error instanceof DataFileError ? error.status : null,
            ),
          );
        }
      });
    return () => controller.abort();
  }
}
