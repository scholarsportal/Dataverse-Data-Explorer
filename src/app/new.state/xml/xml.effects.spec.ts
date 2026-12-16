import { columnTableFromRecord } from '../../services/data-file/column-table';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Action } from '@ngrx/store';
import { provideMockActions } from '@ngrx/effects/testing';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { firstValueFrom, Observable, of, throwError, toArray } from 'rxjs';

import { XmlEffects } from './xml.effects';
import { DataverseFetchActions, XmlManipulationActions } from './xml.actions';
import { initialState as xmlInitialState } from './xml.reducer';
import { DdiService } from '../../services/ddi.service';
import { ApiResponse, ImportVariableFormTemplate } from './xml.interface';
import {
  DataFileEvent,
  DataFileService,
} from '../../services/data-file/data-file.service';
import { DataFileError } from '../../services/data-file/tab-column-parser';

describe('XmlEffects import (issue #197)', () => {
  let actions$: Observable<Action>;
  let effects: XmlEffects;
  let store: MockStore;
  let ddi: DdiService;

  const template: ImportVariableFormTemplate = {
    groups: true,
    label: true,
    literalQuestion: true,
    interviewQuestion: true,
    postQuestion: true,
    universe: true,
    notes: true,
    weight: true,
  };

  // Two groups in the dataset share the name "Demographics".
  const datasetXml =
    '<codeBook><dataDscr>' +
    '<varGrp ID="VG1" var="v1"><labl>Demographics</labl></varGrp>' +
    '<varGrp ID="VG2" var="v2"><labl>Demographics</labl></varGrp>' +
    '<var ID="v1" name="PROV"></var><var ID="v2" name="AGE"></var>' +
    '</dataDscr></codeBook>';

  const clashingImport =
    '<codeBook><dataDscr>' +
    '<varGrp ID="VG9" var="i1"><labl>Demographics</labl></varGrp>' +
    '<var ID="i1" name="PROV"></var>' +
    '</dataDscr></codeBook>';

  const cleanImport =
    '<codeBook><dataDscr>' +
    '<varGrp ID="VG9" var="i1"><labl>Regions</labl></varGrp>' +
    '<var ID="i1" name="PROV"></var>' +
    '</dataDscr></codeBook>';

  const crossTabulation = columnTableFromRecord({
    v1: ['1', '2'],
    v2: ['30', '40'],
  });

  function stateWith(pendingImport: unknown = null) {
    return {
      xml: { ...xmlInitialState, dataset: ddi.XMLtoJSON(datasetXml) },
      dataset: { crossTabulation, pendingImport },
    };
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        XmlEffects,
        provideMockActions(() => actions$),
        provideMockStore({ initialState: { xml: xmlInitialState, dataset: {} } }),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    store = TestBed.inject(MockStore);
    ddi = TestBed.inject(DdiService);
    store.setState(stateWith());
    effects = TestBed.inject(XmlEffects);
  });

  function startImport(
    importedXmlString: string,
    variableTemplate: ImportVariableFormTemplate = template,
  ): Promise<Action> {
    actions$ = of(
      XmlManipulationActions.startImportMetadata({
        importedXmlString,
        variableTemplate,
      }),
    );
    return firstValueFrom(effects.convertImportedDatasetToXML$);
  }

  it('applies the import straight away when no group name clashes', async () => {
    const action = await startImport(cleanImport);
    expect(action).toEqual(
      XmlManipulationActions.importConversionSuccess({
        importDdiData: ddi.XMLtoJSON(cleanImport),
        variableTemplate: template,
        crossTabValues: crossTabulation,
      }),
    );
  });

  it('asks for a decision instead of applying when a group name clashes', async () => {
    const action = await startImport(clashingImport);
    expect(action).toEqual(
      XmlManipulationActions.importGroupReviewRequired({
        importDdiData: ddi.XMLtoJSON(clashingImport),
        variableTemplate: template,
        groupClashes: [
          {
            label: 'Demographics',
            existing: [
              { id: 'VG1', variableCount: 1, variableNames: ['PROV'] },
              { id: 'VG2', variableCount: 1, variableNames: ['AGE'] },
            ],
            imported: [{ id: '0', variableCount: 1, variableNames: ['PROV'] }],
          },
        ],
      }),
    );
  });

  it('does not ask about groups when groups are not being imported', async () => {
    const withoutGroups = { ...template, groups: false };
    const action = await startImport(clashingImport, withoutGroups);
    expect(action.type).toBe(
      XmlManipulationActions.importConversionSuccess.type,
    );
  });

  it('rejects a file that is not a DDI codebook with variables', async () => {
    const action = await startImport('<html><body>not a codebook</body></html>');
    expect(action.type).toBe(XmlManipulationActions.importConversionError.type);
  });

  it('rejects text that is not XML at all', async () => {
    const action = await startImport('just some text');
    expect(action.type).toBe(XmlManipulationActions.importConversionError.type);
  });

  it("applies the pending import with the user's group choices", async () => {
    const importDdiData = ddi.XMLtoJSON(clashingImport);
    store.setState(
      stateWith({ importDdiData, variableTemplate: template, groupClashes: [] }),
    );
    const groupResolutions = { Demographics: { action: 'keepBoth' as const } };
    actions$ = of(
      XmlManipulationActions.confirmImportGroupChoices({ groupResolutions }),
    );
    const action = await firstValueFrom(effects.applyReviewedImport$);
    expect(action).toEqual(
      XmlManipulationActions.importConversionSuccess({
        importDdiData,
        variableTemplate: template,
        groupResolutions,
        crossTabValues: crossTabulation,
      }),
    );
  });

  it('reports an error when choices arrive with no import pending', async () => {
    actions$ = of(
      XmlManipulationActions.confirmImportGroupChoices({ groupResolutions: {} }),
    );
    const action = await firstValueFrom(effects.applyReviewedImport$);
    expect(action.type).toBe(XmlManipulationActions.importConversionError.type);
  });
});

describe('XmlEffects data file loading', () => {
  let actions$: Observable<Action>;
  let effects: XmlEffects;
  let ddi: DdiService;
  let load: jasmine.Spy;

  const table = columnTableFromRecord({ v1: ['1', '2'], v2: ['3', '4'] });
  const ddiXml =
    '<codeBook><fileDscr><fileTxt><dimensns><caseQnty>2</caseQnty>' +
    '</dimensns></fileTxt></fileDscr><dataDscr>' +
    '<var ID="v1" name="A"></var><var ID="v2" name="B"></var>' +
    '</dataDscr></codeBook>';
  const signedDataUrl =
    'https://dv.test/api/v1/access/datafile/42?until=x&user=u&method=GET&token=abc';

  function apiResponse(
    signedUrls: ApiResponse['data']['signedUrls'],
  ): ApiResponse {
    return {
      status: 'OK',
      data: {
        queryParameters: { fileId: 42, fileMetadataId: 7, datasetPid: 'doi:x' },
        signedUrls,
      },
    };
  }

  const dataFileUrl = {
    name: 'retrieveDataFile',
    httpMethod: 'GET',
    signedUrl: signedDataUrl,
    timeOut: 72000,
  };

  beforeEach(() => {
    load = jasmine.createSpy('load');
    TestBed.configureTestingModule({
      providers: [
        XmlEffects,
        provideMockActions(() => actions$),
        provideMockStore({ initialState: { xml: xmlInitialState, dataset: {} } }),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: DataFileService, useValue: { load } },
      ],
    });
    ddi = TestBed.inject(DdiService);
    effects = TestBed.inject(XmlEffects);
  });

  function decoded(signedUrls = [dataFileUrl]): Action {
    return DataverseFetchActions.decodeAndFetchDDISuccess({
      data: ddi.XMLtoJSON(ddiXml),
      apiResponse: apiResponse(signedUrls),
      language: 'en-CA',
    });
  }

  it('streams the signed data file and reports progress', async () => {
    load.and.returnValue(
      of<DataFileEvent[]>(
        { type: 'progress', loaded: 10, total: 20 },
        { type: 'complete', table },
      ),
    );
    actions$ = of(decoded());
    const actions = await firstValueFrom(
      effects.fetchCrossTabValues$.pipe(toArray()),
    );
    expect(load).toHaveBeenCalledWith(signedDataUrl, ['v1', 'v2'], 2);
    expect(actions).toEqual([
      DataverseFetchActions.dataFileProgress({ loaded: 10, total: 20 }),
      DataverseFetchActions.completeCrossTabFetch({
        crossTabData: table,
        ddiData: ddi.XMLtoJSON(ddiXml),
        apiResponse: apiResponse([dataFileUrl]),
        language: 'en-CA',
      }),
    ]);
  });

  // Previously this dispatched an action no reducer handled, so the loading
  // screen never ended.
  it('ends loading with an error when the data file fails', async () => {
    const error = new DataFileError(
      'The data file could not be downloaded (HTTP 403).',
      403,
    );
    load.and.returnValue(throwError(() => error));
    actions$ = of(decoded());
    const action = await firstValueFrom(effects.fetchCrossTabValues$);
    expect(action).toEqual(DataverseFetchActions.fetchDDIError({ error }));
  });

  it('ends loading with an error when there is no data file URL', async () => {
    actions$ = of(decoded([]));
    const action = await firstValueFrom(effects.fetchCrossTabValues$);
    expect(action.type).toBe(DataverseFetchActions.fetchDDIError.type);
    expect(load).not.toHaveBeenCalled();
  });

  it('streams the data file of an unsigned launch', async () => {
    load.and.returnValue(of<DataFileEvent[]>({ type: 'complete', table }));
    actions$ = of(
      DataverseFetchActions.fetchCrosstabStart({
        data: ddi.XMLtoJSON(ddiXml),
        siteURL: 'https://dv.test',
        fileID: 42,
      }),
    );
    const action = await firstValueFrom(effects.fetchCrosstab$);
    expect(load).toHaveBeenCalledWith(
      'https://dv.test/api/access/datafile/42',
      ['v1', 'v2'],
      2,
    );
    expect(action).toEqual(
      DataverseFetchActions.fetchDDISuccess({
        data: ddi.XMLtoJSON(ddiXml),
        crossTabData: table,
        siteURL: 'https://dv.test',
        fileID: 42,
        metadataID: undefined,
        language: undefined,
      }),
    );
  });
});
