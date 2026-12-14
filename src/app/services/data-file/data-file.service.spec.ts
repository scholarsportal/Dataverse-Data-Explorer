import { TestBed } from '@angular/core/testing';
import { firstValueFrom, lastValueFrom, toArray } from 'rxjs';
import { DataFileEvent, DataFileService } from './data-file.service';
import { DataFileRequest, DataFileWorkerMessage } from './data-file.messages';
import { DataFileError } from './tab-column-parser';

// Stands in for the worker so messages can be played back in order.
class FakeWorker {
  onmessage: ((event: MessageEvent<DataFileWorkerMessage>) => void) | null =
    null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly requests: DataFileRequest[] = [];
  terminated = false;

  postMessage(request: DataFileRequest): void {
    this.requests.push(request);
  }

  terminate(): void {
    this.terminated = true;
  }

  send(message: DataFileWorkerMessage): void {
    this.onmessage?.({ data: message } as MessageEvent<DataFileWorkerMessage>);
  }
}

class ServiceWithWorker extends DataFileService {
  constructor(private readonly worker: Worker | null) {
    super();
  }

  protected override createWorker(): Worker | null {
    return this.worker;
  }
}

function tabFileUrl(text: string): string {
  return URL.createObjectURL(
    new Blob([text], { type: 'text/tab-separated-values' }),
  );
}

describe('DataFileService', () => {
  describe('with a worker', () => {
    let worker: FakeWorker;
    let service: DataFileService;

    beforeEach(() => {
      worker = new FakeWorker();
      service = new ServiceWithWorker(worker as unknown as Worker);
    });

    it('sends the request and emits progress, then the table', async () => {
      const events: DataFileEvent[] = [];
      const done = lastValueFrom(
        service.load('https://dv.test/file', ['v1'], 2).pipe(toArray()),
      ).then((all) => events.push(...all));

      expect(worker.requests).toEqual([
        { url: 'https://dv.test/file', variableIDs: ['v1'], expectedRows: 2 },
      ]);
      worker.send({ type: 'progress', loaded: 5, total: 10 });
      worker.send({
        type: 'complete',
        parsed: {
          rowCount: 2,
          variableIDs: ['v1'],
          columns: [{ codes: Uint8Array.from([1, 0]), labels: ['a', 'b'] }],
        },
      });
      await done;

      expect(events[0]).toEqual({ type: 'progress', loaded: 5, total: 10 });
      const complete = events[1];
      expect(complete.type).toBe('complete');
      if (complete.type === 'complete') {
        expect(complete.table.column('v1')).toEqual(['b', 'a']);
      }
      expect(worker.terminated).toBe(true);
    });

    it('turns a worker error message into a DataFileError', async () => {
      const loading = firstValueFrom(service.load('u', ['v1']));
      worker.send({ type: 'error', message: 'Bad file', status: 500 });
      const error = await loading.then(
        () => null,
        (reason: unknown) => reason,
      );
      expect(error).toEqual(jasmine.any(DataFileError));
      expect((error as DataFileError).message).toBe('Bad file');
      expect((error as DataFileError).status).toBe(500);
    });

    it('fails safely when the worker crashes part way through', async () => {
      const loading = lastValueFrom(service.load('u', ['v1']));
      worker.send({ type: 'progress', loaded: 5, total: 10 });
      worker.onerror?.(new ErrorEvent('error'));
      await expectAsync(loading).toBeRejectedWithError(
        DataFileError,
        'The data file could not be read.',
      );
      expect(worker.terminated).toBe(true);
    });

    it('parses on the main thread when the worker never starts', async () => {
      const fetchSpy = spyOn(window, 'fetch').and.resolveTo(
        new Response('A\n1\n2\n'),
      );
      const loading = lastValueFrom(service.load('https://dv.test/f', ['v1']));
      worker.onerror?.(new ErrorEvent('error'));
      const last = await loading;
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(worker.terminated).toBe(true);
      expect(last.type).toBe('complete');
      if (last.type === 'complete') {
        expect(last.table.column('v1')).toEqual(['1', '2']);
      }
    });

    it('stops the worker when the caller unsubscribes', () => {
      const subscription = service.load('u', ['v1']).subscribe();
      subscription.unsubscribe();
      expect(worker.terminated).toBe(true);
    });
  });

  describe('end to end', () => {
    const text = 'A\tB\r\n"01"\t1.5\r\n"02"\t2\r\n';

    it('parses a file in a real worker', async () => {
      const service = TestBed.inject(DataFileService);
      const url = tabFileUrl(text);
      const events = await lastValueFrom(
        service.load(url, ['v1', 'v2']).pipe(toArray()),
      );
      URL.revokeObjectURL(url);
      const complete = events[events.length - 1];
      expect(complete.type).toBe('complete');
      if (complete.type === 'complete') {
        expect(complete.table.column('v1')).toEqual(['01', '02']);
        expect(complete.table.column('v2')).toEqual(['1.5', '2']);
      }
    });

    it('parses a file on the main thread when workers are unavailable', async () => {
      const service = new ServiceWithWorker(null);
      const url = tabFileUrl(text);
      const events = await lastValueFrom(
        service.load(url, ['v1', 'v2']).pipe(toArray()),
      );
      URL.revokeObjectURL(url);
      const complete = events[events.length - 1];
      expect(complete.type).toBe('complete');
      if (complete.type === 'complete') {
        expect(complete.table.column('v1')).toEqual(['01', '02']);
      }
    });

    it('reports a malformed file from the worker as a DataFileError', async () => {
      const service = TestBed.inject(DataFileService);
      const url = tabFileUrl('A\tB\n1\n');
      const loading = lastValueFrom(service.load(url, ['v1', 'v2']));
      await expectAsync(loading).toBeRejectedWithError(
        DataFileError,
        'Line 2 of the data file has 1 values; expected 2.',
      );
      URL.revokeObjectURL(url);
    });
  });
});
