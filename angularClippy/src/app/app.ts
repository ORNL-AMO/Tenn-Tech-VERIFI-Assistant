import { Component, inject, signal } from '@angular/core';
import type { ChatCompletionMessageParam, MLCEngine } from '@mlc-ai/web-llm';
import { MatIconModule } from '@angular/material/icon';

import { corpusInstructions, directCorpusAnswer, formatReviewedExcerpt, INSUFFICIENT_EVIDENCE, validateCorpusReply } from './grounded-answer';
import { findFallbackRecord } from './kb-retrieval';
import { Kb } from './kb.service';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

@Component({
  selector: 'app-root',
  imports: [MatIconModule],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  readonly userMessage = signal('');
  readonly isLoading = signal(true);
  readonly loadingMessage = signal('Loading the local model…');
  readonly messages = signal<ChatMessage[]>([
    { role: 'assistant', content: 'Hello! Ask me about VERIFI.' },
  ]);

  private engine?: MLCEngine;
  private readonly kb = inject(Kb);

  constructor() {
    void this.initEngine();
  }

  async initEngine(): Promise<void> {
    try {
      const { CreateMLCEngine } = await import('@mlc-ai/web-llm');
      this.engine = await CreateMLCEngine('Qwen2.5-1.5B-Instruct-q4f32_1-MLC', {
        initProgressCallback: progress => this.loadingMessage.set(progress.text),
      });
      this.isLoading.set(false);
      this.loadingMessage.set('Ask a question about VERIFI…');
    } catch {
      this.loadingMessage.set('Could not load the local model. Try reloading the page.');
    }
  }

  async sendMessage(): Promise<void> {
    const prompt = this.userMessage().trim();
    const engine = this.engine;
    if (!prompt || !engine || this.isLoading()) {
      return;
    }

    // Start with complete turns, excluding the greeting.
    const history = this.messages().slice(1).slice(-4);
    this.userMessage.set('');
    this.isLoading.set(true);
    this.messages.update(messages => [
      ...messages,
      { role: 'user', content: prompt },
      { role: 'assistant', content: '' },
    ]);

    let reply: string;
    try {
      reply = await this.answerFromCorpus(prompt, history, engine);
    } catch {
      reply = 'I couldn’t generate an answer. Please try again.';
    }

    this.messages.update(messages => [...messages.slice(0, -1), { role: 'assistant', content: reply }]);
    this.isLoading.set(false);
  }

  private async answerFromCorpus(prompt: string, history: ChatMessage[], engine: MLCEngine): Promise<string> {
    const corpus = await this.kb.load().catch(() => undefined);
    if (!corpus) {
      return 'I couldn’t load the reviewed VERIFI starter corpus. Please try again.';
    }

    const directAnswer = directCorpusAnswer(prompt, corpus);
    if (directAnswer) {
      return directAnswer;
    }

    const records = await this.kb.findRecords(prompt);
    if (!records.length) {
      return INSUFFICIENT_EVIDENCE;
    }

    const messages: ChatCompletionMessageParam[] = [
      { role: 'system', content: corpusInstructions(records) },
      ...history,
      { role: 'user', content: prompt },
    ];
    const completion = await engine.chat.completions.create({
      messages,
      temperature: 0.1,
      max_tokens: 450,
    });
    const choice = completion.choices[0];
    const validated = choice?.finish_reason === 'stop'
      ? validateCorpusReply(choice.message.content ?? '', records)
      : INSUFFICIENT_EVIDENCE;
    if (validated !== INSUFFICIENT_EVIDENCE) {
      return validated;
    }

    const fallbackRecord = findFallbackRecord(prompt, records);
    return fallbackRecord ? formatReviewedExcerpt(fallbackRecord) : INSUFFICIENT_EVIDENCE;
  }
}
