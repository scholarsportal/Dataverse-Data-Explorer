import { columnTableFromRecord } from '../../services/data-file/column-table';
import {
  selectCrossTabVariableIDs,
  selectMatchCategories,
  selectOpenVariableChartTable,
  selectOpenVariableHasCategories,
  selectOpenVariableLabel,
  selectOpenVariableSummaryStatistics,
} from './ui.selectors';
import {
  Category,
  SummaryStatistic,
  Variable,
} from '../xml/xml.interface';
import {
  makeVariable,
  withSingleCategoryObject,
  withSingleSumStatObject,
  withoutVariableLabel,
} from '../xml/variable.mock';

describe('selectOpenVariableLabel (issue #208)', () => {
  it('returns the variable label', () => {
    const variables = { v1: makeVariable('v1', 'PROV', []) };
    expect(selectOpenVariableLabel.projector('v1', variables)).toBe(
      'PROV label',
    );
  });

  it('returns an empty string when the variable has no <labl>', () => {
    const variables = {
      v1: withoutVariableLabel(
        makeVariable('v1', 'pes25_data_quality', [{ value: '1', freq: 5 }]),
      ),
    };
    expect(selectOpenVariableLabel.projector('v1', variables)).toBe('');
  });

  it('returns an empty string for an unknown variable', () => {
    expect(selectOpenVariableLabel.projector('missing', {})).toBe('');
  });
});

describe('selectOpenVariableChartTable (issue #208)', () => {
  function table(
    variables: { [id: string]: Variable },
    crossTab: { [id: string]: string[] } = {},
  ) {
    return selectOpenVariableChartTable.projector(
      'v1',
      variables,
      [],
      columnTableFromRecord(crossTab),
    );
  }

  it('builds a row from a single <catgry> parsed as a bare object', () => {
    const variable = withSingleCategoryObject(
      makeVariable('v1', 'cps25_property_1', [{ value: '1', freq: 13114 }]),
    );
    const chart = table({ v1: variable });
    expect(Object.keys(chart)).toEqual(['1']);
    expect(chart['1'].count).toBe('13114');
    expect(chart['1'].category).toBe('label 1');
    expect(selectOpenVariableHasCategories.projector(chart)).toBe(true);
  });

  it('builds rows for an unlabelled multi-category variable', () => {
    const variable = withoutVariableLabel(
      makeVariable('v1', 'pes25_data_quality', [
        { value: '1', freq: 12513 },
        { value: '2', freq: 139 },
      ]),
    );
    const chart = table({ v1: variable });
    expect(Object.keys(chart).sort()).toEqual(['1', '2']);
    expect(selectOpenVariableHasCategories.projector(chart)).toBe(true);
  });

  it('tolerates a category with no <catStat>', () => {
    const variable = makeVariable('v1', 'HRLYEARN', [], {
      catgry: [
        {
          catValu: '9999.97',
          labl: { '#text': 'DK', '@_level': 'category' },
        } as unknown as Category,
      ],
    });
    const chart = table({ v1: variable });
    expect(chart['9999.97'].count).toBe('None');
    expect(chart['9999.97'].weightedCount).toBe('None');
  });

  it('reads unweighted and weighted frequencies from a <catStat> array', () => {
    const variable = makeVariable('v1', 'PROV', [], {
      catgry: [
        {
          catValu: '1',
          labl: { '#text': 'One', '@_level': 'category' },
          catStat: [
            { '#text': '10', '@_type': 'freq' },
            {
              '#text': '12.5',
              '@_type': 'freq',
              '@_wgtd': 'wgtd',
              '@_wgt-var': 'w1',
            },
          ],
        },
      ],
    });
    const chart = table({ v1: variable });
    expect(chart['1'].count).toBe('10');
    expect(chart['1'].weightedCount).toBe('12.5');
  });

  it('falls back to cross-tab values when the variable has no categories', () => {
    const variable = makeVariable('v1', 'FREETEXT', [], {
      catgry: undefined as unknown as Category[],
    });
    const chart = table({ v1: variable }, { v1: ['a', 'a', 'b'] });
    expect(chart['a'].count).toBe('2');
    expect(chart['b'].count).toBe('1');
  });

  it('does not fall back to cross-tab values for REC_NUM', () => {
    const variable = makeVariable('v1', 'REC_NUM', [], {
      catgry: undefined as unknown as Category[],
    });
    const chart = table({ v1: variable }, { v1: ['1', '2'] });
    expect(selectOpenVariableHasCategories.projector(chart)).toBe(false);
  });
});

describe('selectOpenVariableSummaryStatistics', () => {
  function stats(variables: { [id: string]: Variable }) {
    return selectOpenVariableSummaryStatistics.projector('v1', variables, {});
  }

  it('maps every <sumStat> type to its summary field', () => {
    const variable = makeVariable('v1', 'AGE', [], {
      sumStat: [
        { '#text': '1.0', '@_type': 'min' },
        { '#text': '9.0', '@_type': 'max' },
        { '#text': '4.5', '@_type': 'mean' },
        { '#text': '4.0', '@_type': 'medn' },
        { '#text': '.', '@_type': 'mode' },
        { '#text': '2.1', '@_type': 'stdev' },
        { '#text': '100.0', '@_type': 'vald' },
        { '#text': '3.0', '@_type': 'invd' },
      ],
    });
    expect(stats({ v1: variable })).toEqual({
      minimum: '1.0',
      maximum: '9.0',
      mean: '4.5',
      median: '4.0',
      mode: '.',
      standardDeviation: '2.1',
      totalValidCount: '100.0',
      totalInvalidCount: '3.0',
    });
  });

  it('reads a single <sumStat> parsed as a bare object', () => {
    const variable = withSingleSumStatObject(
      makeVariable('v1', 'FREETEXT', [], {
        sumStat: [{ '#text': '20180.0', '@_type': 'vald' }],
      }),
    );
    const result = stats({ v1: variable });
    expect(result.totalValidCount).toBe('20180.0');
    expect(result.mean).toBe('');
  });

  it('returns blank statistics when the variable has no <sumStat>', () => {
    const variable = makeVariable('v1', 'FREETEXT', [], {
      sumStat: undefined as unknown as SummaryStatistic[],
    });
    expect(stats({ v1: variable }).totalValidCount).toBe('');
  });

  it('returns blank statistics for an unknown variable', () => {
    expect(stats({}).totalValidCount).toBe('');
  });
});

describe('selectCrossTabVariableIDs', () => {
  it('lists the selected variables, skipping empty slots', () => {
    expect(
      selectCrossTabVariableIDs.projector([
        { variableID: 'v1', orientation: 'rows' },
        { variableID: '', orientation: '' },
        { variableID: 'v2', orientation: 'cols' },
      ]),
    ).toBe('v1 v2');
  });

  it('is unchanged when a variable moves between rows and columns', () => {
    const before = selectCrossTabVariableIDs.projector([
      { variableID: 'v1', orientation: 'rows' },
    ]);
    const after = selectCrossTabVariableIDs.projector([
      { variableID: 'v1', orientation: 'cols' },
    ]);
    expect(after).toBe(before);
  });
});

describe('selectMatchCategories', () => {
  const categories = { v1: { '1': 'Yes' }, v2: { '1': 'Male' } };
  const values = columnTableFromRecord({ v1: ['1'], v2: ['1'] });

  it('labels only the selected variables', () => {
    expect(
      selectMatchCategories.projector(categories, values, {}, 'v2'),
    ).toEqual({ v2: ['Male'] });
  });

  it('labels nothing when the selection is empty', () => {
    expect(selectMatchCategories.projector(categories, values, {}, '')).toEqual(
      {},
    );
  });
});
