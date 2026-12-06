import { TestBed } from '@angular/core/testing';
import { CreateMLCEngine, type MLCEngine } from '@mlc-ai/web-llm';
import { vi } from 'vitest';

import evaluation from '../../../evaluation/golden-questions.md' with { loader: 'text' };
import markdown from '../knowledge-base/starter-corpus.md' with { loader: 'text' };
import { App } from './app';
import { appConfig } from './app.config';
import { Kb } from './kb.service';

vi.mock('@mlc-ai/web-llm', () => ({ CreateMLCEngine: vi.fn() }));

// Split citations across chunks to check that the app waits for the complete reply.
async function* stream(text: string, finishReason = 'stop') {
  const middle = Math.floor(text.length / 2);
  yield { choices: [{ delta: { content: text.slice(0, middle) }, finish_reason: null }] };
  yield { choices: [{ delta: { content: text.slice(middle) }, finish_reason: null }] };
  yield { choices: [{ delta: {}, finish_reason: finishReason }] };
  yield { choices: [] };
}

const golden = Array.from(evaluation.matchAll(/\*\*Prompt:\*\* “(.+)”/g), ([, prompt]) => prompt);

describe('Verified corpus answers', () => {
  const complete = vi.fn();

  beforeEach(async () => {
    complete.mockReset();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(markdown)));
    vi.mocked(CreateMLCEngine).mockResolvedValue({
      chat: { completions: { create: complete } },
      unload: vi.fn().mockResolvedValue(undefined),
    } as unknown as MLCEngine);

    await TestBed.configureTestingModule({
      imports: [App],
      providers: appConfig.providers,
    }).compileComponents();
  });

  afterEach(() => vi.unstubAllGlobals());

  async function openChat() {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    fixture.detectChanges();
    await vi.waitFor(() => expect(app.isLoading()).toBe(false));
    return { fixture, app };
  }

  async function ask(app: App, prompt: string) {
    app.userMessage.set(prompt);
    await app.sendMessage();
    return app.messages().at(-1);
  }

  it('renders verified Markdown and keeps model citations outside the answer body', async () => {
    const { fixture, app } = await openChat();
    complete.mockResolvedValueOnce(stream(
      'Open **Monthly Meter Data** [KB-DATA-03].\n\n1. Choose Select Method.\n2. Review the data.\n\n**Sources:** [KB-DATA-03]',
    ));

    await ask(app, golden[4]);
    fixture.detectChanges();
    const chat = fixture.nativeElement as HTMLElement;
    const bubble = chat.querySelector('.message-row:last-child .bubble')!;
    await vi.waitFor(() => expect(bubble.querySelector('markdown strong')?.textContent).toBe('Monthly Meter Data'));
    expect(bubble.querySelectorAll('markdown ol li')).toHaveLength(2);
    expect(bubble.querySelector('markdown')?.textContent).not.toContain('KB-DATA-03');
    expect(bubble.querySelector('.answer-sources')?.textContent?.trim()).toBe('Source: KB-DATA-03');
    expect(complete).toHaveBeenCalledWith(expect.objectContaining({
      messages: expect.arrayContaining([
        expect.objectContaining({ role: 'system', content: expect.stringContaining('[KB-DATA-03] Calendarization') }),
        { role: 'user', content: golden[4] },
      ]),
    }));
  });

  it('shows the full reviewed startup list and its source when generation has no usable citation', async () => {
    const { fixture, app } = await openChat();
    // A real but unrelated record ID must not make this generated reply usable.
    complete.mockResolvedValueOnce(stream('Unverified advice. Sources: [KB-DATA-06]'));
    await ask(app, golden[0]);
    fixture.detectChanges();

    const chat = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => expect(chat.querySelectorAll('markdown ol li')).toHaveLength(5));
    expect(chat.querySelector('.answer-sources')?.textContent?.trim()).toBe('Source: KB-SETUP-02');
    expect(chat.textContent).not.toContain('Unverified advice');
  });

  it.each([
    [1, ['KB-SETUP-06']],
    [9, ['KB-ANALYSIS-01', 'KB-ANALYSIS-02']],
    [11, ['KB-ANALYSIS-05', 'KB-ANALYSIS-06']],
  ] as const)('uses reviewed excerpts when a generated reply is cut off for prompt index %i', async (index, ids) => {
    const { app } = await openChat();
    complete.mockResolvedValueOnce(stream('This partial claim should not appear.', 'length'));
    const reply = await ask(app, golden[index]);
    expect(reply?.sourceIds).toEqual(ids);
    expect(reply?.content).not.toContain('This partial claim');
  });

  it('checks for evidence without calling WebLLM for an unrelated question', async () => {
    const { app } = await openChat();
    const reply = await ask(app, 'What is the capital of Peru?');
    expect(complete).not.toHaveBeenCalled();
    expect(reply?.content).toContain('Could you tell me');
    expect(reply?.sourceIds).toBeUndefined();
  });

  it('keeps both citations and preserves the reviewed warning', async () => {
    const { app } = await openChat();
    complete.mockResolvedValueOnce(stream(
      'Review the plotted values and possible outliers.\n\nSources: [KB-DATA-05], [KB-NAV-05], [KB-DATA-05]',
    ));
    const reply = await ask(app, 'Where can I check data quality, outliers, and duplicate readings?');
    expect(reply?.sourceIds).toEqual(expect.arrayContaining(['KB-DATA-05', 'KB-NAV-05']));
    expect(reply?.sourceIds).toHaveLength(2);
    expect(reply?.content).toContain('**Warning:**');
    expect(reply?.content).not.toMatch(/KB-[A-Z]+-\d+/);
  });

  it('collects all the reviewed records and answers each listed intent even if generation declines', async () => {
    const { app } = await openChat();
    const kb = TestBed.inject(Kb);
    await kb.load();
    expect(kb.getRecords()).toHaveLength(24);
    const greeting = app.messages().slice(0, 1);
    complete.mockImplementation(async () => stream('INSUFFICIENT_EVIDENCE'));

    for (const record of kb.getRecords()) {
      expect(record.intents.length, record.id).toBeGreaterThan(0);
      for (const prompt of record.intents) {
        app.messages.set(greeting);
        const reply = await ask(app, prompt);
        expect(reply?.sourceIds, prompt).toContain(record.id);
      }
    }
  });

  it('retrieves the expected records for the golden questions that use document lookup', async () => {
    const { app } = await openChat();
    const sources = [
      ['KB-SETUP-02'], ['KB-SETUP-06'], ['KB-SETUP-06'], ['KB-DATA-02'],
      ['KB-DATA-03'], ['KB-DATA-04'], ['KB-DATA-06'], ['KB-DATA-05'], ['KB-NAV-05'],
      ['KB-ANALYSIS-01', 'KB-ANALYSIS-02'], ['KB-ANALYSIS-04'], ['KB-ANALYSIS-05', 'KB-ANALYSIS-06'],
    ];
    for (const [index, expected] of sources.entries()) {
      const records = await app.findRecords(golden[index]);
      expect(records.map(record => record.id), golden[index]).toEqual(expect.arrayContaining(expected));
    }
  });

  it.each([
    [7, ['KB-DATA-05'], /Do not delete.*solely/],
    [12, ['KB-SETUP-04', 'KB-NAV-06'], /verify a backup.*VERIFI support/],
    [13, ['KB-NAV-05'], /without the relevant data and settings/],
    [14, ['KB-ANALYSIS-06'], /does not contain an authoritative VERIFI savings formula/],
  ] as const)('handles golden question %i without asking the model to guess', async (index, sources, text) => {
    const { app } = await openChat();
    const reply = await ask(app, golden[index]);
    expect(complete).not.toHaveBeenCalled();
    expect(reply?.sourceIds).toEqual(expect.arrayContaining([...sources]));
    expect(reply?.content).toMatch(text);
  });

  it('does not render raw HTML or remote images from an assistant response', async () => {
    const { fixture, app } = await openChat();
    complete.mockResolvedValueOnce(stream(
      'Calendarization allocates readings to months. <img src="https://example.test/raw">\n\n![example](https://example.test/markdown)\n\nSources: [KB-DATA-03]',
    ));
    await ask(app, golden[4]);
    fixture.detectChanges();
    const chat = fixture.nativeElement as HTMLElement;
    expect(chat.querySelector('.answer-sources')?.textContent).toContain('KB-DATA-03');
    await vi.waitFor(() => expect(chat.querySelector('.message-row:last-child markdown p')?.textContent).toContain('Calendarization allocates'));
    expect(chat.querySelector('markdown img')).toBeNull();
  });
});
