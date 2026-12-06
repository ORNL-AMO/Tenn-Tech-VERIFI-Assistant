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

## Reviewed answers and source footers

`findRecords()` compares each question with the starter corpus's example questions and keywords.
The app sends matching reviewed records to the local WebLLM model. It checks the finished
reply's record IDs against those matches and displays the IDs in a separate source footer.
When generation fails or produces unusable citations, the app shows a clearly matching
reviewed excerpt or asks for clarification. Warnings from cited records are kept in the reply.
The assistant's Markdown renders as paragraphs, lists, and emphasis.

Run `npm run test:corpus` to check retrieval, source footers, and the fallback for all listed
intents without loading a GPU model. Score the actual model separately with the
[golden questions](../evaluation/golden-questions.md).

## Running end-to-end tests

For end-to-end (e2e) testing, run:

```bash
ng e2e
```

Angular CLI does not come with an end-to-end testing framework by default. You can choose one that suits your needs.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
