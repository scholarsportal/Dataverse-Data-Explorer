import { DataverseFetchActions } from '../xml/xml.actions';
import { columnTableFromRecord } from '../../services/data-file/column-table';
import { datasetReducer, initialState } from './dataset.reducer';
import { ddiJSONStructure } from '../xml/xml.interface';

describe('datasetReducer data file', () => {
  const ddiData = {} as ddiJSONStructure;

  it('replaces the observations when a dataset finishes loading', () => {
    const first = columnTableFromRecord({ v1: ['1'] });
    const second = columnTableFromRecord({ v2: ['2'] });
    let state = datasetReducer(
      initialState,
      DataverseFetchActions.fetchDDISuccess({
        data: ddiData,
        crossTabData: first,
        siteURL: 'https://dv.test',
        fileID: 1,
      }),
    );
    expect(state.crossTabulation).toBe(first);
    state = datasetReducer(
      state,
      DataverseFetchActions.fetchDDISuccess({
        data: ddiData,
        crossTabData: second,
        siteURL: 'https://dv.test',
        fileID: 2,
      }),
    );
    // A different file's columns must not linger.
    expect(state.crossTabulation).toBe(second);
    expect(state.crossTabulation.column('v1')).toBeUndefined();
    expect(state.operationStatus.download).toBe('success');
  });

  it('ends a pending download when the data file fails', () => {
    const pending = datasetReducer(
      initialState,
      DataverseFetchActions.fetchDDIStart({ siteURL: 'https://dv.test', fileID: 1 }),
    );
    const state = datasetReducer(
      pending,
      DataverseFetchActions.fetchDDIError({ error: new Error('x') }),
    );
    expect(state.operationStatus.download).toBe('error');
  });
});
