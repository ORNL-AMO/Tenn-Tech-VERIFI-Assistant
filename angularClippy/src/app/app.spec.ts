import { TestBed } from '@angular/core/testing';
import { CreateMLCEngine, type MLCEngine } from '@mlc-ai/web-llm';
import { vi } from 'vitest';

import { App } from './app';
import { INSUFFICIENT_EVIDENCE } from './grounded-answer';
import { type KbRecord } from './kb-retrieval';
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
  answer: 'Calendarization allocates readings from irregular billing periods to calendar months.',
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
});
