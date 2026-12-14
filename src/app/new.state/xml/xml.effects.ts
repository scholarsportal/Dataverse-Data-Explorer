import { inject, Injectable } from '@angular/core';
import { Actions, createEffect, ofType } from '@ngrx/effects';
import { Store } from '@ngrx/store';
import { DataverseFetchActions, XmlManipulationActions } from './xml.actions';
import {
  catchError,
  debounceTime,
  delay,
  exhaustMap,
  map,
  of,
  switchMap,
  tap,
  withLatestFrom,
} from 'rxjs';
import { DdiService } from '../../services/ddi.service';
import {
  DataFileEvent,
  DataFileService,
} from '../../services/data-file/data-file.service';
import { DatasetActions } from '../dataset/dataset.actions';
import {
  changeAssignedWeightForMultipleVariables,
  changeGroupsForMultipleVariables,
  changeWeightForSelectedVariables,
  datasetVariableIDs,
  declaredCaseCount,
  findImportGroupClashes,
  fullyChangeMultipleVariables,
  hasImportableVariables,
} from './xml.util';
import { selectDatasetState } from './xml.selectors';
import {
  selectDatasetVariableCrossTabValues,
  selectPendingImport,
} from '../dataset/dataset.selectors';

@Injectable()
export class XmlEffects {
  private actions$ = inject(Actions);
  private store = inject(Store);

  loadingForMoreThan15Seconds = createEffect(() => {
    return this.actions$.pipe(
      ofType(DataverseFetchActions.fetchDDIStart),
      delay(15000),
      map(() => DataverseFetchActions.fetchDDIErrorAfter15Seconds()),
    );
  });

  loadingDecodedForMoreThan15Seconds = createEffect(() => {
    return this.actions$.pipe(
      ofType(DataverseFetchActions.fetchCrosstabStart),
      delay(15000),
      map(() => DataverseFetchActions.fetchDDIErrorAfter15Seconds()),
    );
  });

  /**
   * Effect to fetch dataset from Dataverse
   *
   * This effect is triggered by the DataverseFetchActions.fetchDDIStart action.
   * It uses the DdiService to fetch the dataset from Dataverse based on the provided
   * fileID, siteURL, and metadataID. On success, it dispatches the fetchDDISuccess action
   * with the fetched data. On error, it dispatches the fetchDDIError action.
   *
   * @param ddiService - The service used to fetch the dataset
   *
   * @returns An Observable that emits either a fetchDDISuccess or fetchDDIError action based on the fetch result
   */
  fetchDataset$ = createEffect(
    (ddiService: DdiService = inject(DdiService)) => {
      return this.actions$.pipe(
        ofType(DataverseFetchActions.fetchDDIStart),
        exhaustMap(({ fileID, siteURL, metadataID, language }) =>
          ddiService
            .fetchDatasetFromDataverse(fileID, siteURL, metadataID)
            .pipe(
              map((data) =>
                DataverseFetchActions.fetchCrosstabStart({
                  data,
                  fileID,
                  siteURL,
                  metadataID,
                  language,
                }),
              ),
              catchError((error) => {
                return of(DataverseFetchActions.fetchDDIError(error));
              }),
            ),
        ),
      );
    },
  );

  fetchCrosstab$ = createEffect(
    (dataFileService: DataFileService = inject(DataFileService)) => {
      return this.actions$.pipe(
        ofType(DataverseFetchActions.fetchCrosstabStart),
        switchMap(({ data, fileID, siteURL, metadataID, language }) =>
          dataFileService
            .load(
              `${siteURL}/api/access/datafile/${fileID}`,
              datasetVariableIDs(data),
              declaredCaseCount(data),
            )
            .pipe(
              map((event) =>
                event.type === 'progress'
                  ? progressAction(event)
                  : DataverseFetchActions.fetchDDISuccess({
                      data,
                      crossTabData: event.table,
                      fileID,
                      siteURL,
                      metadataID,
                      language,
                    }),
              ),
              catchError((error) =>
                of(DataverseFetchActions.fetchDDIError({ error })),
              ),
            ),
        ),
      );
    },
  );

  decodeSignedURLBeforeFetch$ = createEffect(
    (ddiService: DdiService = inject(DdiService)) => {
      return this.actions$.pipe(
        ofType(DataverseFetchActions.decodeURLAndFetch),
        exhaustMap(({ url }) =>
          ddiService.fetchDecodedURL(atob(url)).pipe(
            map((data) => DataverseFetchActions.decodeSuccess({ data })),
            catchError((error) => {
              return of(DataverseFetchActions.fetchDDIError(error));
            }),
          ),
        ),
      );
    },
  );

  fetchSignedURL$ = createEffect(
    (ddiService: DdiService = inject(DdiService)) => {
      return this.actions$.pipe(
        ofType(DataverseFetchActions.decodeSuccess),
        exhaustMap(({ data }) =>
          ddiService
            .fetchSignedURL(
              data.data.signedUrls.find(
                (url) => url.name === 'retrieveDataFileDDI',
              )?.signedUrl || '',
            )
            .pipe(
              map((xml) => {
                return DataverseFetchActions.decodeAndFetchDDISuccess({
                  data: xml,
                  apiResponse: data,
                });
              }),
              catchError((error) => {
                return of(DataverseFetchActions.fetchDDIError(error));
              }),
            ),
        ),
      );
    },
  );

  fetchCrossTabValues$ = createEffect(
    (dataFileService: DataFileService = inject(DataFileService)) => {
      return this.actions$.pipe(
        ofType(DataverseFetchActions.decodeAndFetchDDISuccess),
        switchMap(({ apiResponse, data, language }) => {
          const urlForCrossTab = apiResponse?.data.signedUrls.find(
            (url) => url.name === 'retrieveDataFile',
          )?.signedUrl;
          if (!urlForCrossTab) {
            return of(
              DataverseFetchActions.fetchDDIError({
                error: new Error('No URL found for the data file'),
              }),
            );
          }
          return dataFileService
            .load(urlForCrossTab, datasetVariableIDs(data), declaredCaseCount(data))
            .pipe(
              map((event) =>
                event.type === 'progress'
                  ? progressAction(event)
                  : DataverseFetchActions.completeCrossTabFetch({
                      crossTabData: event.table,
                      ddiData: data,
                      apiResponse: apiResponse,
                      language,
                    }),
              ),
              // Without the data file the explorer cannot work, so this
              // ends loading with an error rather than leaving it pending.
              catchError((error) =>
                of(DataverseFetchActions.fetchDDIError({ error })),
              ),
            );
        }),
      );
    },
  );

  bulkVariableModalSave$ = createEffect(() => {
    return this.actions$.pipe(
      ofType(XmlManipulationActions.startBulkVariableModalSave),
      exhaustMap(({ variableIDs, newVariableValue, allVariables }) => {
        const updatedVariables = fullyChangeMultipleVariables(
          Object.values(structuredClone(allVariables)),
          variableIDs,
          newVariableValue,
        );
        return of(
          XmlManipulationActions.bulkSaveVariableModalSuccess({
            updatedVariables,
          }),
        );
      }),
    );
  });

  clearBulkVariableSaveStatus$ = createEffect(() => {
    return this.actions$.pipe(
      ofType(XmlManipulationActions.bulkSaveVariableModalSuccess),
      delay(10000),
      map(() => XmlManipulationActions.clearSaveVariableModalSuccess()),
    );
  });

  bulkSaveWeightAndGroupChange$ = createEffect(() => {
    return this.actions$.pipe(
      ofType(XmlManipulationActions.bulkSaveWeightAndGroupChange),
      exhaustMap(
        ({
          variableIDs,
          allVariables,
          groupsToUpdate,
          weightToUpdate,
          allGroups,
          crossTabMetadata,
        }) => {
          // Weighted frequencies are computed from the weight variable's raw
          // data. If that data never loaded, refuse the assignment instead of
          // silently writing zero frequencies for every category.
          const isApplyingWeight =
            !!weightToUpdate && weightToUpdate !== 'remove';
          const weightData = crossTabMetadata.column(weightToUpdate);
          if (
            isApplyingWeight &&
            (!Array.isArray(weightData) || weightData.length === 0)
          ) {
            return of(
              XmlManipulationActions.bulkSaveWeightAndGroupChangeError({
                error: 'weight-data-unavailable',
              }),
            );
          }
          // Update groups
          const updatedGroups = changeGroupsForMultipleVariables(
            Object.values(structuredClone(allGroups)),
            variableIDs,
            groupsToUpdate,
          );
          // Update assigned weight for variables
          const updatedAssignedWeightVariables =
            changeAssignedWeightForMultipleVariables(
              Object.values(structuredClone(allVariables)),
              variableIDs,
              weightToUpdate,
            );
          // Create object of updated assigned weight variables
          const updatedAssignedWeightVariablesObject = Object.fromEntries(
            updatedAssignedWeightVariables.map((variable) => [
              variable['@_ID'],
              variable,
            ]),
          );
          // Update weights for all variables
          const updateWeightsForAllVariables = changeWeightForSelectedVariables(
            updatedAssignedWeightVariablesObject,
            variableIDs,
            weightToUpdate,
            crossTabMetadata,
          );
          return of(
            XmlManipulationActions.bulkSaveWeightAndGroupChangeSuccess({
              updatedGroups,
              updatedVariables: updateWeightsForAllVariables,
            }),
          );
        },
      ),
    );
  });

  clearBulkVariableStatusSuccess$ = createEffect(() => {
    return this.actions$.pipe(
      ofType(
        XmlManipulationActions.bulkSaveWeightAndGroupChangeSuccess,
        XmlManipulationActions.bulkSaveWeightAndGroupChangeError,
      ),
      delay(10000),
      map(() => DatasetActions.clearVariableSaveStatus()),
    );
  });

  uploadDataset$ = createEffect(
    (ddiService: DdiService = inject(DdiService)) => {
      return this.actions$.pipe(
        ofType(DataverseFetchActions.datasetUploadStart),
        exhaustMap(({ ddiData, siteURL, fileID, apiKey }) =>
          ddiService
            .uploadDatasetToDataverse(siteURL, fileID, ddiData, apiKey)
            .pipe(
              map((data) => {
                if (data?.error) {
                  return DataverseFetchActions.datasetUploadError({
                    error: data.error,
                  });
                }
                return DataverseFetchActions.datasetUploadSuccess({
                  response: data,
                });
              }),
              catchError((error) =>
                of(DataverseFetchActions.datasetUploadError({ error })),
              ),
            ),
        ),
      );
    },
  );

  secureUploadData$ = createEffect(
    (ddiService: DdiService = inject(DdiService)) => {
      return this.actions$.pipe(
        ofType(DataverseFetchActions.startSecureDatasetUpload),
        exhaustMap(({ ddiData, secureUploadURL }) =>
          ddiService
            .uploadWithSecurityDatasetToDataverse(ddiData, secureUploadURL)
            .pipe(
              map((data) => {
                if (data?.error) {
                  return DataverseFetchActions.datasetUploadError({
                    error: data.error,
                  });
                }
                return DataverseFetchActions.datasetUploadSuccess({
                  response: data,
                });
              }),
              catchError((error) =>
                of(DataverseFetchActions.datasetUploadError({ error })),
              ),
            ),
        ),
      );
    },
  );

  clearDatasetUploadStatus$ = createEffect(() => {
    return this.actions$.pipe(
      ofType(DataverseFetchActions.datasetUploadSuccess),
      delay(10000),
      map(() => DatasetActions.clearDatasetUploadStatus()),
    );
  });

  /**
   * Parses the imported file. If its group names can be paired with the
   * dataset's groups, the import is applied straight away. If some names are
   * ambiguous, nothing is applied until the user has chosen what to do.
   */
  convertImportedDatasetToXML$ = createEffect(
    (ddiService: DdiService = inject(DdiService)) => {
      return this.actions$.pipe(
        ofType(XmlManipulationActions.startImportMetadata),
        withLatestFrom(
          this.store.select(selectDatasetState),
          this.store.select(selectDatasetVariableCrossTabValues),
        ),
        map(([{ importedXmlString, variableTemplate }, xml, crossTabValues]) => {
          try {
            const importDdiData = ddiService.XMLtoJSON(importedXmlString);
            if (!hasImportableVariables(importDdiData)) {
              return XmlManipulationActions.importConversionError({
                error: 'The file is not a DDI codebook with variables',
              });
            }
            const groupClashes = variableTemplate.groups
              ? findImportGroupClashes(xml.dataset, importDdiData)
              : [];
            if (groupClashes.length > 0) {
              return XmlManipulationActions.importGroupReviewRequired({
                importDdiData,
                variableTemplate,
                groupClashes,
              });
            }
            return XmlManipulationActions.importConversionSuccess({
              importDdiData,
              variableTemplate,
              crossTabValues,
            });
          } catch (error) {
            return XmlManipulationActions.importConversionError({
              error:
                error instanceof Error
                  ? error.message
                  : 'Failed to parse imported XML file',
            });
          }
        }),
      );
    },
  );

  applyReviewedImport$ = createEffect(() => {
    return this.actions$.pipe(
      ofType(XmlManipulationActions.confirmImportGroupChoices),
      withLatestFrom(
        this.store.select(selectPendingImport),
        this.store.select(selectDatasetVariableCrossTabValues),
      ),
      map(([{ groupResolutions }, pendingImport, crossTabValues]) => {
        if (!pendingImport) {
          return XmlManipulationActions.importConversionError({
            error: 'There is no import waiting to be applied',
          });
        }
        return XmlManipulationActions.importConversionSuccess({
          importDdiData: pendingImport.importDdiData,
          variableTemplate: pendingImport.variableTemplate,
          groupResolutions,
          crossTabValues,
        });
      }),
    );
  });
}

function progressAction(
  event: Extract<DataFileEvent, { type: 'progress' }>,
): ReturnType<typeof DataverseFetchActions.dataFileProgress> {
  return DataverseFetchActions.dataFileProgress({
    loaded: event.loaded,
    total: event.total,
  });
}
