import { ParsedColumns } from './column-table';

export interface DataFileRequest {
  url: string;
  variableIDs: string[];
  expectedRows?: number;
}

export type DataFileWorkerMessage =
  | { type: 'progress'; loaded: number; total: number | null }
  | { type: 'complete'; parsed: ParsedColumns }
  | { type: 'error'; message: string; status: number | null };
