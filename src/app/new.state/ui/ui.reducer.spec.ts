import { DataverseFetchActions } from '../xml/xml.actions';
import { initialState, uiReducer } from './ui.reducer';

describe('uiReducer data file progress', () => {
  function progressAfter(loaded: number, total: number | null) {
    return uiReducer(
      { ...initialState, progress: 44 },
      DataverseFetchActions.dataFileProgress({ loaded, total }),
    );
  }

  it('fills the bar from 44% to 99% as the file arrives', () => {
    expect(progressAfter(0, 100).progress).toBe(44);
    expect(progressAfter(50, 100).progress).toBe(72);
    expect(progressAfter(100, 100).progress).toBe(99);
  });

  it('never passes 99% before the data is parsed', () => {
    expect(progressAfter(150, 100).progress).toBe(99);
  });

  it('keeps the bar where it is when the size is unknown', () => {
    const state = progressAfter(5_000_000, null);
    expect(state.progress).toBe(44);
    expect(state.dataFileProgress).toEqual({ loaded: 5_000_000, total: null });
  });
});
