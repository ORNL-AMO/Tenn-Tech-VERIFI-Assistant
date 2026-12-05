# AngularClippy

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 21.2.26.

## Development server

To start a local development server, run:

```bash
ng serve
```

Once the server is running, open your browser and navigate to `http://localhost:4200/`. The application will automatically reload whenever you modify any of the source files.

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This will compile your project and store the build artifacts in the `dist/` directory. By default, the production build optimizes your application for performance and speed.

## Running unit tests

To execute unit tests with the [Vitest](https://vitest.dev/) test runner, use the following command:

```bash
ng test
```

## Reviewed corpus answers

The app serves the reviewed corpus at `knowledge-base/starter-corpus.md`.
Here’s how a chat turn uses those records:

1. In `app.ts`, `sendMessage()` gathers recent messages and adds an assistant placeholder.
2. In `kb.service.ts`, `load()` parses the Markdown. The service can give a fixed warning for
   certain requests. For other questions, `findRecords()` matches example intents, titles, or keywords.
3. Back in `app.ts`, `answerFromCorpus()` asks for clarification if there are no matching records.
   Otherwise, `getWebLlmResponse()` puts those records in WebLLM's system message and collects
   the reply in chunks.
4. The service checks the citations against the retrieved records. If the model cannot give a
   cited answer, the app shows the reviewed text for a clear match or asks for clarification.

Run `npm run test:corpus` to check parsing, retrieval against the golden questions, citations,
and warnings. Run `npm test -- --watch=false` to also check that the app displays the expected
answers for the corpus intents. These tests use a mock model and need no GPU or model download.

## Running end-to-end tests

For end-to-end (e2e) testing, run:

```bash
ng e2e
```

Angular CLI does not come with an end-to-end testing framework by default. You can choose one that suits your needs.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
