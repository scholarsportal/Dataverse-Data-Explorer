import { createFeatureSelector, createSelector } from '@ngrx/store';
import {
  ChartData,
  SummaryStatistics,
  UIState,
  VariableForm,
} from './ui.interface';
import {
  selectDatasetProcessedGroups,
  selectDatasetProcessedVariables,
  selectVariablesWithCorrespondingGroups,
} from '../xml/xml.selectors';
import {
  selectDatasetAllVariableCategories,
  selectDatasetVariableCrossTabValues,
} from '../dataset/dataset.selectors';
import {
  buildTable,
  createTable,
  matchCategoriesWithLabels,
  transformCombinationsToChartData,
  truncatedText,
} from './util';
import { toArray } from '../../shared/util/array';

export const selectUIFeature = createFeatureSelector<UIState>('ui');

export const selectDatasetProgress = createSelector(
  selectUIFeature,
  (state) => state.progress,
);

export const selectDataFileProgress = createSelector(
  selectUIFeature,
  (state) => state.dataFileProgress,
);

export const selectBodyToggleState = createSelector(
  selectUIFeature,
  (state) => state.bodyToggle,
);

export const selectSelectedWeightVariable = createSelector(
  selectUIFeature,
  (state) => state.bodyState.crossTab.weight.weightVariableID,
);

export const selectOpenVariableID = createSelector(
  selectUIFeature,
  (state) => state.bodyState.variables.openVariable.variableID,
);

export const selectOpenVariableName = createSelector(
  selectOpenVariableID,
  selectDatasetProcessedVariables,
  (id, variables) => {
    return variables[id]?.['@_name'] || '';
  },
);

export const selectOpenVariableLabel = createSelector(
  selectOpenVariableID,
  selectDatasetProcessedVariables,
  (id, variables) => {
    // <labl> is optional in DDI; a missing one must not abort the modal render
    return variables[id]?.labl?.['#text'] || '';
  },
);

export const selectOpenVariableMode = createSelector(
  selectUIFeature,
  (state) => state.bodyState.variables.openVariable.mode,
);

export const selectOpenVariableInCrossTabSelection = createSelector(
  selectUIFeature,
  (state) => {
    const selection = Object.values(state.bodyState.crossTab.selection);
    const openVariable = state.bodyState.variables.openVariable.variableID;
    let inCrossTab = false;
    for (const value of selection) {
      if (value.variableID === openVariable) {
        inCrossTab = true;
        break;
      }
    }
    return inCrossTab;
  },
);

export const selectCurrentGroupID = createSelector(
  selectUIFeature,
  (state) => state.bodyState.variables.groupSelectedID,
);

export const selectVariablesCategoriesMissing = createSelector(
  selectUIFeature,
  (state) => state.bodyState.variables.categoriesDeclaredMissing,
);

export const selectCrossTabCategoriesMissing = createSelector(
  selectUIFeature,
  (state) => state.bodyState.crossTab.missingCategories,
);

export const selectImportComponentState = createSelector(
  selectUIFeature,
  (state) => state.bodyState.variables.importComponentState,
);

const selectOpenVariableGroups = createSelector(
  selectOpenVariableID,
  selectDatasetProcessedVariables,
  selectDatasetProcessedGroups,
  selectVariablesWithCorrespondingGroups,
  (variableID, variables, processedGroups, correspondingGroups) => {
    const groups: { [groupID: string]: string }[] = [];
    if (correspondingGroups[variableID]) {
      correspondingGroups[variableID].map((value) =>
        groups.push({ [value]: processedGroups[value].labl || 'NO LABEL' }),
      );
    }
    return groups;
  },
);

export const selectOpenVariableCategoriesMissing = createSelector(
  selectOpenVariableID,
  selectVariablesCategoriesMissing,
  (openVariableID, selectCategories) => {
    const missingCategories: string[] = [];
    if (selectCategories[openVariableID]) {
      return selectCategories[openVariableID];
    }
    return missingCategories;
  },
);

export const selectVariableSelectionContext = createSelector(
  selectUIFeature,
  (state) => state.bodyState.variables.variableSelectionContext,
);

export const selectCrossTabSelection = createSelector(
  selectUIFeature,
  (state) => state.bodyState.crossTab.selection || [],
);

// The selected variable IDs as one space-separated string. A string compares
// by value, so moving a variable between rows and columns does not relabel
// its observations; only adding or removing a variable does.
export const selectCrossTabVariableIDs = createSelector(
  selectCrossTabSelection,
  (selection) =>
    selection
      .map((v) => v.variableID)
      .filter(Boolean)
      .join(' '),
);

// Recreate cross tab values by matching categories with raw cross tab values using data from selecDatasetAllVariableCategories.
// At this point we also remove rows that are in the missing categories.
// Only the variables in the cross-tab selection are matched.
export const selectMatchCategories = createSelector(
  selectDatasetAllVariableCategories,
  selectDatasetVariableCrossTabValues,
  selectCrossTabCategoriesMissing,
  selectCrossTabVariableIDs,
  (allCategories, crossTabValues, missingCategories, variableIDs) => {
    return matchCategoriesWithLabels(
      allCategories,
      crossTabValues,
      missingCategories,
      variableIDs ? variableIDs.split(' ') : [],
    );
  },
);

export const selectWeightVariableData = createSelector(
  selectSelectedWeightVariable,
  selectDatasetVariableCrossTabValues,
  (weightVariableID, crossTabValues) => {
    const weights = weightVariableID
      ? crossTabValues.column(weightVariableID)
      : undefined;
    return weights ? weights.map(Number) : [];
  },
);

export const selectCrossTabulationData = createSelector(
  selectCrossTabSelection,
  selectMatchCategories,
  selectDatasetProcessedVariables,
  selectWeightVariableData,

  (
    crossTabSelection,
    processedAndMatchedCategories,
    variables,
    weightVariableData,
  ) => {
    // Get row and column variable IDs from selection
    const rowVariables = crossTabSelection
      .filter((v) => v.orientation === 'rows')
      .map((v) => v.variableID);
    const colVariables = crossTabSelection
      .filter((v) => v.orientation === 'cols')
      .map((v) => v.variableID);

    // Create the data array for pivottable.js
    const pivotData = createTable(
      processedAndMatchedCategories,
      Object.fromEntries(
        crossTabSelection.map((v) => [
          v.variableID,
          `${variables[v.variableID]?.['@_name'] || v.variableID} - ${variables[v.variableID]?.['labl']?.['#text'] || v.variableID}`,
        ]),
      ),
      weightVariableData,
    );

    const hasData = pivotData.length > 0;
    const rowLabels = rowVariables
      .filter((id) => id && variables[id])
      .map(
        (id) =>
          `${variables[id]?.['@_name'] || id} - ${
            variables[id]?.['labl']?.['#text']
          }`,
      );
    const colLabels = colVariables
      .filter((id) => id && variables[id])
      .map(
        (id) =>
          `${variables[id]?.['@_name'] || id} - ${
            variables[id]?.['labl']?.['#text']
          }`,
      );
    // console.log('col labels', colLabels);
    const numberOfRows = rowVariables.filter(
      (label) => label.trim() !== '',
    ).length;
    const numberOfCols = colVariables.filter(
      (label) => label.trim() !== '',
    ).length;
    const newPivotData = pivotData.filter(
      (value) => Object.keys(value).length === numberOfCols + numberOfRows + 1,
    );
    return hasData
      ? {
          pivotData: newPivotData,
          rows: rowLabels,
          cols: colLabels,
          hasData,
        }
      : {
          pivotData: [],
          rows: [],
          cols: [],
          hasData: false,
        };
  },
);

export const selectOpenVariableChartTable = createSelector(
  selectOpenVariableID,
  selectDatasetProcessedVariables,
  selectOpenVariableCategoriesMissing,
  selectDatasetVariableCrossTabValues,
  (variableID, variables, missing, crossTabValues) => {
    const chart: ChartData = {};
    let totalCount = 0;
    let totalWeightCount = 0;
    // A single <catgry> or <catStat> parses as a bare object, and <catStat>
    // may be absent entirely; normalize both so neither can throw
    const categories = toArray(variables[variableID]?.catgry);
    categories.forEach((value) => {
      let count: string = 'None';
      let weightedCount: string = 'None';
      toArray(value.catStat).forEach((state) => {
        if (state['@_wgtd']) {
          weightedCount = String(state['#text']);
          totalWeightCount += Number(state['#text']);
        } else {
          count = String(state['#text']);
          totalCount += Number(state['#text']);
        }
      });
      chart[value.catValu] = {
        category: value.labl?.['#text'] ? value.labl['#text'] : 'NO LABEL',
        count,
        weightedCount,
        countPercent: 0,
        weightedCountPercent: 0,
        invalid: missing.includes(value.catValu.toString()),
      };
    });
    if (
      categories.length === 0 &&
      variables[variableID]?.['@_name'] !== 'REC_NUM'
    ) {
      let highestCount = 0;
      const openVariableCrossTabValues = crossTabValues.column(variableID);
      if (openVariableCrossTabValues) {
        openVariableCrossTabValues.map((value) => {
          chart[value]
            ? (chart[value].count = `${Number(chart[value].count) + 1}`)
            : (chart[value] = {
                category: value,
                count: '1',
                countPercent: 0,
                weightedCount: '0',
                weightedCountPercent: 0,
                invalid: missing.includes(value.toString()),
              });
          if (Number(chart[value].count) > highestCount) {
            highestCount = Number(chart[value].count);
          }
          totalCount += 1;
        });
      }
    }
    Object.values(chart)?.forEach((value) => {
      value.countPercent =
        (Number(value.count) / totalCount) * 100 || Number.NEGATIVE_INFINITY;
      value.weightedCountPercent =
        (Number(value.weightedCount) / totalWeightCount) * 100 ||
        Number.NEGATIVE_INFINITY;
    });
    return chart;
  },
);

export const selectOpenVariableHasCategories = createSelector(
  selectOpenVariableChartTable,
  (chart) => {
    return Object.keys(chart).length > 0;
  },
);

export const selectOpenVariableChart = createSelector(
  selectOpenVariableChartTable,
  selectOpenVariableCategoriesMissing,
  (table, invalid) => {
    const chart: { x: number; y: string }[] = [];
    Object.values(table).map((values, index) => {
      const value = Object.keys(table)[index];
      if (!invalid.includes(value)) {
        chart.push({
          x: Number(values.count),
          y: truncatedText(values.category),
        });
      }
    });
    return chart;
  },
);

export const selectOpenVariableChartReference = createSelector(
  selectOpenVariableChart,
  selectOpenVariableChartTable,
  (chart, table) => {
    const emptyValue: string[] = [];
    if (chart) {
      Object.values(table).map(({ category }) => {
        emptyValue.push(category);
      });
    }
    return emptyValue;
  },
);

export const selectOpenVariableFormState = createSelector(
  selectOpenVariableID,
  selectDatasetProcessedVariables,
  selectOpenVariableGroups,
  (variableID, processedVariables, groups) => {
    let formState: VariableForm = { isWeight: false, groups: [] };
    if (processedVariables[variableID]) {
      const notesArray = processedVariables[variableID]?.notes;
      let notes = '';
      if (Array.isArray(notesArray)) {
        notesArray.map((item) => {
          if (typeof item === 'string') {
            notes = item;
          }
        });
      }
      formState = {
        isWeight: !!processedVariables[variableID]['@_wgt'],
        groups: groups,
        label: processedVariables[variableID].labl?.['#text'] || '',
        literalQuestion: processedVariables[variableID].qstn?.qstnLit || '',
        interviewQuestion: processedVariables[variableID].qstn?.ivuInstr || '',
        postQuestion: processedVariables[variableID].qstn?.postQTxt || '',
        universe: processedVariables[variableID].universe,
        notes,
        assignedWeight: processedVariables[variableID]['@_wgt-var'],
      };
    }
    return formState;
  },
);

export const selectOpenVariableSummaryStatistics = createSelector(
  selectOpenVariableID,
  selectDatasetProcessedVariables,
  selectDatasetProcessedGroups,
  (variableID, processedVariables) => {
    const summaryStatistics: SummaryStatistics = {
      mode: '',
      minimum: '',
      standardDeviation: '',
      median: '',
      mean: '',
      maximum: '',
      totalValidCount: '',
      totalInvalidCount: '',
    };
    // A single <sumStat> parses as a bare object and the element is optional;
    // normalize so neither case can throw and abort the modal render
    toArray(processedVariables[variableID]?.sumStat).forEach((value) => {
      switch (value['@_type']) {
        case 'mean':
          summaryStatistics.mean = String(value['#text']);
          break;
        case 'mode':
          summaryStatistics.mode = String(value['#text']);
          break;
        case 'medn':
          summaryStatistics.median = String(value['#text']);
          break;
        case 'invd':
          summaryStatistics.totalInvalidCount = String(value['#text']);
          break;
        case 'min':
          summaryStatistics.minimum = String(value['#text']);
          break;
        case 'stdev':
          summaryStatistics.standardDeviation = String(value['#text']);
          break;
        case 'max':
          summaryStatistics.maximum = String(value['#text']);
          break;
        case 'vald':
          summaryStatistics.totalValidCount = String(value['#text']);
          break;
      }
    });
    return summaryStatistics;
  },
);

export const selectCrossCharts = createSelector(
  selectCrossTabulationData,
  (crossTabData) => {
    const crossChart: {
      labels: string[];
      datasets: {
        label: string;
        data: number[];
      }[];
    } = {
      labels: [],
      datasets: [],
    };

    const countedCombinations = buildTable({
      rows: crossTabData.rows,
      cols: crossTabData.cols,
      table: crossTabData.pivotData,
    });
    const chartData = transformCombinationsToChartData(countedCombinations);

    return chartData || crossChart;
  },
);
