import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { TranslateModule } from '@ngx-translate/core';
import { MatomoTracker } from 'ngx-matomo-client';
import { HeaderComponent } from './header.component';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { globalInitialState } from '../../new.state/xml/xml.interface';

describe('HeaderComponent', () => {
  let component: HeaderComponent;
  let fixture: ComponentFixture<HeaderComponent>;
  let store: MockStore;
  const initialState = globalInitialState;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HeaderComponent, TranslateModule.forRoot()],
      providers: [
        provideMockStore({ initialState }),
        provideHttpClient(),
        {
          provide: MatomoTracker,
          useValue: jasmine.createSpyObj<MatomoTracker>('MatomoTracker', [
            'setDocumentTitle',
            'trackPageView',
            'trackEvent',
          ]),
        },
      ],
    });
    fixture = TestBed.createComponent(HeaderComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    store = TestBed.inject(MockStore);
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('links variable metadata download to the stored DDI URL', () => {
    const signedUrl =
      'https://dv.test/api/v1/access/datafile/42/metadata/ddi?token=abc';
    store.setState({
      ...initialState,
      xml: {
        ...initialState.xml,
        info: {
          secureUploadUrl: null,
          siteURL: 'https://dv.test',
          fileID: 42,
          ddiDownloadUrl: signedUrl,
        },
      },
    });
    const meta = component
      .downloadOptions()
      .find((item) => item.label === 'DOWNLOAD_META');
    expect(meta?.url).toBe(signedUrl);
  });
});
