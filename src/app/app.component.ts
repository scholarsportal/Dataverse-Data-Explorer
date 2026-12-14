import {
  Component,
  computed,
  effect,
  inject,
  OnDestroy,
  OnInit,
  signal,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Store } from '@ngrx/store';
import { CommonModule } from '@angular/common';
import { HeaderComponent } from './components/header/header.component';
import {
  selectDatasetDownloadedSuccessfully,
  selectDatasetDownloadPending,
} from './new.state/dataset/dataset.selectors';
import { DataverseFetchActions } from './new.state/xml/xml.actions';
import { BodyComponent } from './components/body/body.component';
import {
  selectDatasetChromeError,
  selectDatasetError,
} from './new.state/xml/xml.selectors';
import {
  selectDataFileProgress,
  selectDatasetProgress,
} from './new.state/ui/ui.selectors';
import { TranslateService, TranslateModule } from '@ngx-translate/core';
import { Languages } from './../assets/i18n/localizations';
import { Subject, takeUntil } from 'rxjs';

@Component({
  selector: 'dct-root',
  template: `
    <div class="md:grid main">
      @if (loaded()) {
        <dct-header class="header border-b"></dct-header>
        <dct-body class="body" />
      } @else if (loading()) {
        <div class="h-screen w-screen flex flex-col items-center my-auto">
          <h1 class="my-auto w-full font-bold dark:text-light-on-primary">
            <label
              class="flex flex-col items-center justify-center text-center"
            >
              <span class="animate-pulse text-5xl">
                {{ 'APP.LOADING' | translate }}
              </span>
              <progress
                max="100"
                [value]="progress()"
                class="w-1/2 rounded-xl mx-auto my-5"
                id="dataset-progress"
                aria-label="Loading dataset..."
              ></progress>
              @if (dataFileMegabytes(); as megabytes) {
                <span class="text-lg font-thin">
                  @if (megabytes.total !== null) {
                    {{ 'APP.LOADING_DATA_FILE' | translate: megabytes }}
                  } @else {
                    {{ 'APP.LOADING_DATA_FILE_UNKNOWN_SIZE' | translate: megabytes }}
                  }
                </span>
              }
              @if (chromeError()) {
                <span class="text-2xl">
                  {{ 'APP.LOADING_WARNING' | translate }}
                </span>
                <a
                  href="{{ guideLink() }}"
                  class="text-lg font-thin underline"
                  target="_blank"
                >
                  {{ 'APP.LOADING_WARNING_3' | translate }}
                </a>
              }
            </label>
          </h1>
        </div>
      } @else if (error()) {
        <div
          class="beautiful h-screen w-screen flex flex-col justify-around items-center"
        >
          <h1 class="text-6xl text-white font-sans font-bold">
            An Error Occurred
          </h1>
          <p class="font-bold w-2/3 text-4xl text-white text-center">
            @if (error().type === 'fetch') {
              Error fetching dataset: {{ error().message }}
            } @else {
              An unexpected error occurred. Please try again later.
            }
          </p>
          <p class="font-thin my-10 w-2/3 text-2xl text-white text-center">
            Please go back to your Dataverse instance and try again. If the
            problem persists, contact your system administrator.
          </p>
        </div>
      } @else {
        <div
          class="beautiful h-screen w-screen flex flex-col justify-around items-center"
        >
          <h1 class="text-6xl text-white font-sans font-bold">
            Welcome Data Curators
          </h1>
          <p class="font-bold w-2/3 text-4xl text-white">
            If you are seeing this page, your link has expired. Please go back
            to your Dataverse instance for a new link to your dataset.
          </p>
          <p class="font-thin my-10 w-2/3 text-2xl text-white">
            The Data Explorer allows data owners and curators to view summary
            statistics for variables and to create and edit variable-level
            metadata for any tabular file in a dataset.
          </p>
        </div>
      }
    </div>
  `,
  styleUrls: ['./app.component.css'],
  standalone: true,
  imports: [HeaderComponent, CommonModule, BodyComponent, TranslateModule],
})
export class AppComponent implements OnInit, OnDestroy {
  private store = inject(Store);
  loading = this.store.selectSignal(selectDatasetDownloadPending);
  loaded = this.store.selectSignal(selectDatasetDownloadedSuccessfully);
  error = this.store.selectSignal(selectDatasetError);
  progress = this.store.selectSignal(selectDatasetProgress);
  private dataFileProgress = this.store.selectSignal(selectDataFileProgress);
  dataFileMegabytes = computed(() => {
    const progress = this.dataFileProgress();
    if (!progress) {
      return null;
    }
    return {
      loaded: toMegabytes(progress.loaded),
      total: progress.total === null ? null : toMegabytes(progress.total),
    };
  });
  chromeError = this.store.selectSignal(selectDatasetChromeError);
  guideLink = signal<string | null>(null);
  private route = inject(ActivatedRoute);
  private translate = inject(TranslateService);
  private destroy$ = new Subject<void>();

  constructor() {
    const lang = Languages.find((x) => x.id == navigator.language);
    if (lang) {
      this.setLang(lang.id);
    } else {
      this.setLang('en-CA');
    }
    if (localStorage.getItem('language') === 'en-CA') {
      this.guideLink.set(
        'https://learn.scholarsportal.info/all-guides/odesi/working-with-data/#Accessing-Data-Explorer-Through-Odesi',
      );
    } else if (localStorage.getItem('language') === 'fr-CA') {
      this.guideLink.set(
        'https://learn.scholarsportal.info/fr/guides/odesi/travailler-avec-des-donnees/#Accder-lExplorateur-de-donnes-laide-de-Odesi',
      );
    }
  }

  ngOnInit() {
    this.route.queryParams
      .pipe(takeUntil(this.destroy$))
      .subscribe((params) => {
        this.setTheme();
        const callback = (params['callback'] as string) || null;
        const siteURL = params['siteUrl'] as string;
        const fileID =
          (params['fileId'] as number) ||
          (params['fileID'] as number) ||
          (params['dfId'] as number);
        // If a dataset is in French then we automatically set the language to French
        const language = params['locale'] as string;
        const dvLocale = Languages.find((x) => x.dv == language);
        if (dvLocale) {
          localStorage.setItem('language', dvLocale.id);
          setTimeout(() => {
            this.setLang(dvLocale.id);
          }, 500);
        } else {
          const lang = Languages.find((x) => x.id == navigator.language);
          if (lang) {
            this.setLang(lang.id);
          } else {
            this.setLang('en-CA');
          }
        }
        // The identifier to specify the version of the dataset to load
        const metadataID = params['metadataID'] as number;
        if (callback) {
          return this.store.dispatch(
            DataverseFetchActions.decodeURLAndFetch({ url: callback }),
          );
        } else if (siteURL && fileID) {
          return this.store.dispatch(
            DataverseFetchActions.fetchDDIStart({
              fileID,
              siteURL,
              language,
              metadataID,
            }),
          );
        }
      });
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }

  private setTheme() {
    if (localStorage.getItem('theme')) {
      const theme = localStorage.getItem('theme') as string;
      document.body.setAttribute('data-theme', theme);
    } else {
      const darkThemeMq = window.matchMedia('(prefers-color-scheme: dark)');
      if (darkThemeMq.matches) {
        localStorage.setItem('theme', 'dark');
        document.body.setAttribute('data-theme', 'dark');
      } else {
        localStorage.setItem('theme', 'light');
        document.body.setAttribute('data-theme', 'light');
      }
    }
  }

  private setLang(lang: string) {
    const local = localStorage.getItem('language');
    if (local) {
      this.translate.setDefaultLang(local);
      this.translate.use(local);
    } else {
      localStorage.setItem('language', lang);
      this.translate.setDefaultLang(lang);
      this.translate.use(lang);
    }
  }
}

function toMegabytes(bytes: number): string {
  return (bytes / 1_000_000).toFixed(0);
}
