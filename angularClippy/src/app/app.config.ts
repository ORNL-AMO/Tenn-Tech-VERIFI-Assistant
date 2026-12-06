import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter } from '@angular/router';
import { MARKED_OPTIONS, provideMarkdown } from 'ngx-markdown';

import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    // Keep Markdown lists and emphasis, but don't load images or raw HTML from model output.
    provideMarkdown({
      markedOptions: {
        provide: MARKED_OPTIONS,
        useValue: {
          walkTokens: (token: { type: string; text?: string; tokens?: unknown[] }) => {
            if (token.type === 'html' || token.type === 'image') {
              token.type = 'text';
              token.text = '';
              token.tokens = [];
            }
          },
        },
      },
    }),
  ]
};
