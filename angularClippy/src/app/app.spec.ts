import { TestBed } from '@angular/core/testing';
import { CreateMLCEngine, type MLCEngine } from '@mlc-ai/web-llm';
import { vi } from 'vitest';

import markdown from '../knowledge-base/starter-corpus.md' with { loader: 'text' };
import { App } from './app';
import { INSUFFICIENT_EVIDENCE } from './grounded-answer';
import { parseCorpus, type KbRecord } from './kb-retrieval';
import { Kb } from './kb.service';

vi.mock('@mlc-ai/web-llm', () => ({ CreateMLCEngine: vi.fn() }));

const record: KbRecord = {
  id: 'KB-DATA-03',
  title: 'Calendarization',
  category: 'Meters and data',
  status: 'Reviewed',
  appliesTo: 'VERIFI v0',
  intents: ['Why should I calendarize bills?'],
  keywords: ['calendarization'],
  safety: 'Normal',
  answer: 'Calendarization allocates readings from irregular billing periods to calendar months. Open **Monthly Meter Data** and choose **Select Method**.',
  sources: [],
};

describe('App corpus answers', () => {
  const createCompletion = vi.fn();
  const findRecords = vi.fn();

  beforeEach(async () => {
    createCompletion.mockReset();
    findRecords.mockReset();
    vi.mocked(CreateMLCEngine).mockResolvedValue({
      chat: { completions: { create: createCompletion } },
    } as unknown as MLCEngine);

    await TestBed.configureTestingModule({
      imports: [App],
      providers: [{
        provide: Kb,
        useValue: { load: async () => [record], findRecords },
      }],
    }).compileComponents();
  });

  it('sends the retrieved source to WebLLM and displays the answer with its citation', async () => {
    findRecords.mockResolvedValue([record]);
    createCompletion.mockResolvedValue({
      choices: [{
        message: { content: 'It allocates irregular readings to calendar months [KB-DATA-03].' },
        finish_reason: 'stop',
      }],
    });

    const fixture = TestBed.createComponent(App);
    await vi.waitFor(() => expect(fixture.componentInstance.isLoading()).toBe(false));
    fixture.componentInstance.userMessage.set('What is calendarization?');
    await fixture.componentInstance.sendMessage();
    fixture.detectChanges();

    expect(createCompletion).toHaveBeenCalledWith(expect.objectContaining({
      messages: [
        { role: 'system', content: expect.stringContaining(record.answer) },
        { role: 'user', content: 'What is calendarization?' },
      ],
    }));
    expect(fixture.nativeElement.textContent).toContain('[KB-DATA-03]');
  });

  it('skips the model when the corpus has no matching records', async () => {
    findRecords.mockResolvedValue([]);
    const fixture = TestBed.createComponent(App);
    await vi.waitFor(() => expect(fixture.componentInstance.isLoading()).toBe(false));
    fixture.componentInstance.userMessage.set('What is the capital of Peru?');
    await fixture.componentInstance.sendMessage();

    expect(createCompletion).not.toHaveBeenCalled();
    expect(fixture.componentInstance.messages().at(-1)?.content).toBe(INSUFFICIENT_EVIDENCE);
  });

  it('shows the reviewed guidance when the model declines to answer the calendarization question', async () => {
    findRecords.mockResolvedValue([record]);
    createCompletion.mockResolvedValue({
      choices: [{ message: { content: 'INSUFFICIENT_EVIDENCE' }, finish_reason: 'stop' }],
    });

    const fixture = TestBed.createComponent(App);
    await vi.waitFor(() => expect(fixture.componentInstance.isLoading()).toBe(false));
    fixture.componentInstance.userMessage.set('What is calendarization, and how do I set it up?');
    await fixture.componentInstance.sendMessage();
    fixture.detectChanges();

    const answer = fixture.componentInstance.messages().at(-1)?.content;
    expect(answer).toMatch(/^Calendarization allocates/);
    expect(answer).toContain('Open Monthly Meter Data and choose Select Method.');
    expect(answer).toMatch(/\n\nSource: \[KB-DATA-03\]$/);
  });

  it.each([
    {
      prompt: 'I just opened VERIFI for the first time. What should I do?',
      source: {
        ...record,
        id: 'KB-SETUP-02',
        title: 'First startup',
        intents: ['I just opened VERIFI. What should I do first?'],
        keywords: ['first time'],
        answer: 'Create a new account, load a VERIFI backup, or explore sample data.',
      },
      finishReason: 'stop',
    },
    {
      prompt: 'I have several facilities and years of utility and production data. What is the best way to enter it?',
      source: {
        ...record,
        id: 'KB-SETUP-06',
        title: 'Choosing and completing a data-entry method',
        intents: ['How do I upload data?'],
        keywords: ['Excel template', 'wizard', 'manual entry'],
        answer: 'Use the VERIFI Excel template for several facilities, then open Upload Data.',
      },
      finishReason: 'length',
    },
  ])('shows reviewed setup guidance for $source.id when generation cannot answer', async ({ prompt, source, finishReason }) => {
    findRecords.mockResolvedValue([source]);
    createCompletion.mockResolvedValue({
      choices: [{ message: { content: 'INSUFFICIENT_EVIDENCE' }, finish_reason: finishReason }],
    });

    const fixture = TestBed.createComponent(App);
    await vi.waitFor(() => expect(fixture.componentInstance.isLoading()).toBe(false));
    fixture.componentInstance.userMessage.set(prompt);
    await fixture.componentInstance.sendMessage();

    const answer = fixture.componentInstance.messages().at(-1)?.content;
    expect(answer).toContain(`[${source.id}]`);
    expect(answer).toContain(source.answer);
  });

  it('answers every reviewed corpus intent with its source when the model declines', async () => {
    const corpus = parseCorpus(markdown);
    expect(corpus.length).toBeGreaterThan(0);

    // Exercise the real corpus service while keeping the app test independent of the browser model.
    TestBed.overrideProvider(Kb, { useValue: new Kb() });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(markdown)));
    createCompletion.mockResolvedValue({
      choices: [{ message: { content: 'INSUFFICIENT_EVIDENCE' }, finish_reason: 'stop' }],
    });

    try {
      const fixture = TestBed.createComponent(App);
      const app = fixture.componentInstance;
      await vi.waitFor(() => expect(app.isLoading()).toBe(false));
      const greeting = app.messages().slice(0, 1);

      for (const source of corpus) {
        expect(source.intents.length, source.id).toBeGreaterThan(0);
        for (const prompt of source.intents) {
          app.messages.set(greeting);
          app.userMessage.set(prompt);
          await app.sendMessage();

          const answer = app.messages().at(-1)?.content;
          expect(answer, prompt).toContain(`[${source.id}]`);
          if (source.warning && answer?.includes('Source:')) {
            expect(answer, prompt).toContain(source.warning);
          } else if (source.safety === 'Destructive-action warning') {
            expect(answer, prompt).toMatch(/permanently remove.*verify a backup.*VERIFI support/);
          }
        }
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
