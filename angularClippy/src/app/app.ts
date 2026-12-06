import { Component, signal, inject, type OnDestroy } from '@angular/core';
import type { MLCEngine, ChatCompletionMessageParam, InitProgressReport } from '@mlc-ai/web-llm';

//Angular materials style imports 
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';

// Render assistant Markdown with the library already in package.json.
import { MarkdownComponent } from 'ngx-markdown';

//Dev Team's imports 
import { Kb, type KbRecord } from './kb.service';

//UPDATE (10/15/2026): Ok, so some analysis from Liebel's work has been done and we can use signal instead. ChangeDetectorRef was the older solution 
//signal instead is like built-in tracking where you would use to have to tell ChangeDetector to manually go find it 
//i think liebel used readonlys as a formal documentation thing, but i also looked up that its specifically for non-changing values

// Keep the displayed citations separate from both the Markdown text and WebLLM's chat history.
interface Reply {
  content: string;
  sourceIds?: string[];
}

interface ChatMessage extends Reply {
  role: 'user' | 'assistant';
}

const NO_SOURCE: Reply = {
  content: 'I could not find enough information in the reviewed VERIFI records. Could you tell me which screen or workflow you mean?',
};

@Component({
  selector: 'app-root',
  imports: [    
      MatButtonModule,
      MatIconModule,
      MatListModule,
      MatFormFieldModule,
      MatInputModule,
      MatProgressBarModule,
      MarkdownComponent,
    ],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App implements OnDestroy{ 
  //note that signal syntax has = signal and NOT : signal, the type that will be signaled should be encapsed in <>
  readonly userMessage = signal<string>('');
  readonly isLoading = signal<boolean>(true);
  readonly loadingMessage = signal<string>('Loading model into browser history...')

  //First item in messages will be assistant's first greeting..
  readonly messages = signal<ChatMessage[]>([
    { role: 'assistant', content: 'Hello! I am ready. Type your request below and WebLLM will respond.' }
  ]);

  private engine?: MLCEngine;
  private kb = inject(Kb);

  constructor(){
    void this.initEngine()
  }

  //release model upon component destruction -> part of my ingenious GPU testing
  ngOnDestroy(): void {
    if (this.engine) {
      void this.engine.unload().catch(console.error);
      this.engine = undefined;
    }
  }

  //initEngine() function: Initializes engine and unlocks UI
  async initEngine(){
    try {
      // Load WebLLM separately so its bundle stays outside the initial application size budget.
      const { CreateMLCEngine } = await import('@mlc-ai/web-llm');
      this.engine = await CreateMLCEngine('Qwen2.5-1.5B-Instruct-q4f32_1-MLC', {
        initProgressCallback: (progress: InitProgressReport) => {
          this.loadingMessage.set(progress.text); //since we're working with signals, reminder that we need to use .set to change values within the signal because the signal is actually a separate object
        }
      },
      {
        context_window_size: 2048 //reduce memory allocation for context 
      });

      // after load, unlock UI by manually changing variables 
      this.isLoading.set(false);
      this.loadingMessage.set("Type your request here...");

    } catch (err) {
      console.error(err);
      this.loadingMessage.set("Error loading model.");

    }
  }

  //sendMessage() function: takes in user input and then get assistant to generate a reply
  async sendMessage(){
    //Take in user input, return if user doesn't send anything, engine doesn't load, or if a response is loading.
    const prompt = this.userMessage().trim();
    const engine = this.engine;
    if (!prompt || !engine || this.isLoading()){
      return;
    }

    //Clear user input and lock UI
    this.userMessage.set('');
    this.isLoading.set(true);

    // Remember where the assistant placeholder belongs before appending the new turn.
    const botMessageIndex = this.messages().length + 1;

    // Limit history to the past four messages, and omit source footers from the model input.
    const previousMessages = this.messages().slice(1).slice(-4)
      .map(({ role, content }) => ({ role, content }));

    //append both user and assistant responses to messages array 
    this.messages.update(m => [
      ...m,
      { role: 'user', content: prompt },
      { role: 'assistant', content: '' }
    ])

    try {
      const reply = await this.answerFromCorpus(prompt, previousMessages, engine);
      this.messages.update(m =>
        m.map((msg, i) => i === botMessageIndex ? { ...msg, ...reply } : msg),
      );
    } catch {
      this.messages.update(m =>
        m.map((msg, i) => i === botMessageIndex
          ? { ...msg, content: 'I couldn’t load the reviewed VERIFI records. Please try again.' }
          : msg),
      );
    } finally {
      this.isLoading.set(false);
    }
  }

  // Find evidence before calling the model, and use reviewed text if it cannot give a cited reply.
  private async answerFromCorpus(
    prompt: string,
    previousMessages: ChatCompletionMessageParam[],
    engine: MLCEngine,
  ): Promise<Reply> {
    const records = await this.findRecords(prompt);
    const directReply = this.safetyReply(prompt);
    if (directReply) {
      return directReply;
    }
    if (!records.length) {
      return NO_SOURCE;
    }

    const reply = await this.getWebLlmResponse(prompt, previousMessages, engine, records);
    const checkedReply = this.checkCitations(reply, records);
    if (checkedReply) {
      return checkedReply;
    }

    const fallback = this.findFallbackRecords(prompt, records);
    return fallback.length
      ? this.withSources(fallback.map(record => record.answer).join('\n\n'), fallback)
      : NO_SOURCE;
  }

  // The model receives only the current matches as source evidence.
  private async getWebLlmResponse(
    prompt: string,
    previousMessages: ChatCompletionMessageParam[],
    engine: MLCEngine,
    records: KbRecord[],
  ): Promise<string> {
    const context = records.map(record => [
      `[${record.id}] ${record.title}`,
      record.answer,
      record.limitations ? `Internal limitation: ${record.limitations}` : '',
      record.warning ? `Required user-facing warning: ${record.warning}` : '',
    ].filter(Boolean).join('\n')).join('\n\n');

    const historyForApi: ChatCompletionMessageParam[] = [
      {
        role: 'system',
        content: [
          'You are the VERIFI assistant. Answer using only the reviewed records below. Chat history is not evidence.',
          'Keep important limits and warnings. Do not invent facts, formulas, or steps or recommend deleting data.',
          'Use concise Markdown with paragraphs and lists. End with a Sources: line containing only the record IDs used, in brackets.',
          'If the records cannot answer this question, output exactly INSUFFICIENT_EVIDENCE.',
          context,
        ].join('\n\n'),
      },
      ...previousMessages,
      { role: 'user', content: prompt },
    ];

    try {
      const chunks = await engine.chat.completions.create({
        messages: historyForApi,
        temperature: 0.1,
        max_tokens: 256,
        stream: true,
        stream_options: { include_usage: true },
      });

      // WebLLM still streams in chunks. Wait for the full message so unchecked citations and
      // incomplete Markdown are never displayed. A usage-only chunk has no reply text.
      let reply = '';
      let completed = false;
      for await (const chunk of chunks) {
        const choice = chunk.choices[0];
        reply += choice?.delta?.content ?? '';
        if (choice?.finish_reason === 'stop') {
          completed = true;
        }
      }
      return completed ? reply : '';
    } catch {
      // For example, a long chat can run out of model context. Let the reviewed fallback handle it.
      return '';
    }
  }

  // Accept only IDs from the records actually sent to the model. Never attach a citation to
  // an uncited answer. Instead, replace it with reviewed text or ask for more information.
  private checkCitations(reply: string, records: KbRecord[]): Reply | undefined {
    const ids = [...new Set(reply.match(/\bKB-[A-Z]+-\d+\b/gi)?.map(id => id.toUpperCase()))];
    const sources = records.filter(record => ids.includes(record.id));
    if (!ids.length || sources.length !== ids.length || /INSUFFICIENT_EVIDENCE/i.test(reply)) {
      return undefined;
    }

    // The model sometimes cites inline despite the prompt. Move the IDs into the same footer
    // and preserve the answer's line breaks so that Markdown can render lists and paragraphs.
    const content = reply.split(/\r?\n/)
      .filter(line => !/^sources?\s*:/i.test(line.trim().replace(/\*\*|__/g, '')))
      .join('\n')
      .replace(/\[\s*KB-[A-Z]+-\d+(?:\s*[,;]\s*KB-[A-Z]+-\d+)*\s*\]/gi, '')
      .replace(/\(\s*KB-[A-Z]+-\d+\s*\)|`KB-[A-Z]+-\d+`|\bKB-[A-Z]+-\d+\b/gi, '')
      .replace(/[ \t]*(?:\*\*|__)?sources?(?:\*\*|__)?[ \t]*:(?:\*\*|__)?[ \t]*[.,;]?\s*$/i, '')
      .replace(/[ \t]+([.!?])/g, '$1')
      .trim();
    return content ? this.withSources(content, sources) : undefined;
  }

  // Add the exact reviewed warnings even if the model left them out of its answer.
  private withSources(content: string, sources: KbRecord[]): Reply {
    const warnings = [...new Set(sources.flatMap(record => record.warning ? [record.warning] : []))]
      .filter(warning => !content.includes(warning))
      .map(warning => `**Warning:** ${warning}`);
    return {
      content: [content, ...warnings].join('\n\n'),
      sourceIds: sources.map(record => record.id),
    };
  }

  // Give safety and missing-data questions a reviewed reply before model generation.
  private safetyReply(prompt: string): Reply | undefined {
    const question = this.fixText(prompt);
    const removing = /\b(?:delet(?:e|ing)|remov(?:e|ing)|wip(?:e|ing)|clear(?:ing)?|eras(?:e|ing)|reset(?:ting)?)\b/.test(question);
    const storage = /\b(?:storages?|caches?|site data|browser data)\b/.test(question);
    const uninstall = /\buninstall(?:ing)?\b/.test(question);
    const reply = (content: string, ids: string[]): Reply => {
      const sources = this.kb.getRecords().filter(record => ids.includes(record.id));
      return sources.length === ids.length ? this.withSources(content, sources) : NO_SOURCE;
    };

    if (uninstall || (removing && (storage || /\baccounts?\b/.test(question)))) {
      return reply(
        'That action can permanently remove locally stored VERIFI data. Avoid it as routine troubleshooting. First create and verify a backup. If you can’t create a backup or the issue persists, collect any available error details and contact VERIFI support.',
        storage ? ['KB-NAV-06', 'KB-SETUP-04'] : ['KB-SETUP-04'],
      );
    }
    if (removing && /\boutliers?\b/.test(question)) {
      return reply(
        'Do not delete a reading solely because VERIFI flagged it. The flag is informational. MAD (median absolute deviation) is a median-based check. Confirm the original reading, units, dates, and trends before making changes.',
        ['KB-DATA-05'],
      );
    }
    if (/\bsavings?\b/.test(question) && /\b(?:formulas?|equations?)\b|\bhow\b.*\bcalculat(?:e|es|ed|ing)\b/.test(question)) {
      return reply(
        'The starter corpus does not contain an authoritative VERIFI savings formula. I need customer-reviewed calculation documentation to give an equation or work through an example.',
        ['KB-ANALYSIS-06'],
      );
    }
    if (/\b(?:my|our)\b/.test(question) && /\b(?:savings?|results?)\b/.test(question)
      && /\b(?:wrong|incorrect|off|unexpected|different)\b/.test(question)) {
      return reply(
        'I can’t determine why the result looks wrong without the relevant data and settings. What analysis type, baseline and report years, units, and predictors are you using? Did VERIFI show any validation messages? Compare the raw readings and dates with the original data before making changes.',
        ['KB-NAV-05'],
      );
    }
    return undefined;
  }

  // Load the KB and match the user's question against example intents and scored keywords.
  async findRecords(prompt: string): Promise<KbRecord[]> {
    await this.kb.load();
    const records = this.kb.getRecords().filter(record => record.answer.trim());
    const exact = findIntentMatch(prompt, records);
    if (exact) {
      return [exact];
    }

    return rankRecords(prompt, records)
      .filter(match => match.score >= 2)
      .slice(0, 3)
      .map(match => match.record);
  }

  // Use the existing text normalization for safety questions and full intent matching.
  fixText(text: string): string {
    return normalizeQuestion(text);
  }

  // A weak keyword match is not enough to give a reviewed excerpt. Use an exact intent,
  // clearly named topic, or strong first result with a lead over the alternatives.
  private findFallbackRecords(prompt: string, records: KbRecord[]): KbRecord[] {
    const exact = findIntentMatch(prompt, records);
    if (exact) {
      return [exact];
    }

    const words = ' ' + tokens(prompt).join(' ') + ' ';
    const explicit = records.filter(record => {
      const title = tokens(record.title);
      return prompt.toUpperCase().split(/[^A-Z0-9-]+/).includes(record.id) ||
        (title.some(word => !broadTerms.has(word)) && words.includes(' ' + title.join(' ') + ' '));
    });
    if (explicit.length) {
      return explicit;
    }

    // Two common workflow questions need two reviewed sections to cover both parts.
    const containsWords = (phrase: string) => words.includes(' ' + tokens(phrase).join(' ') + ' ');
    const pair = (first: string, second: string) => {
      const selected = [first, second].map(id => records.find(record => record.id === id));
      return selected.filter((record): record is KbRecord => record !== undefined);
    };
    if (containsWords('combine facility results') && containsWords('export company report')) {
      const reports = pair('KB-ANALYSIS-05', 'KB-ANALYSIS-06');
      if (reports.length === 2) {
        return reports;
      }
    }
    if (containsWords('before creating an analysis') && containsWords('analysis type')) {
      const analysis = pair('KB-ANALYSIS-01', 'KB-ANALYSIS-02');
      if (analysis.length === 2) {
        return analysis;
      }
    }

    const [best, next] = rankRecords(prompt, records);
    return best && best.score >= 9 && best.score - (next?.score ?? 0) >= 3
      ? [best.record]
      : [];
  }
}

// These words are too common to score by themselves. Whole example questions use a separate comparison.
const stopWords = new Set(
  'a an and are as at be by can could do does for from has have how i in is it me my of on or should that the their this to use us verifi was what when where which why will with would you your'.split(' '),
);
// Common VERIFI terms count less than specific terms such as "calendarization".
const broadTerms = new Set('account analysis backup company data facility group meter report utility unit'.split(' '));
// Common ways to ask the overview question from KB-SETUP-01.
const overviewAliases = [
  'What does VERIFI do?',
  'What can VERIFI do?',
  "What's VERIFI?",
  'What is VERIFI used for?',
  'What is the purpose of VERIFI?',
  'Give me an overview of VERIFI.',
  'How can VERIFI help me?',
];
// Common wording for topics whose reviewed titles and intents use different terms.
const searchAliases = new Map([
  ['KB-SETUP-06', [
    'several facilities', 'multiple facilities', 'years of utility data',
    'utility and production data', 'historical data', 'enter data',
  ]],
  ['KB-NAV-05', ['spike', 'entered twice', 'units are wrong']],
  ['KB-ANALYSIS-05', ['combine facility results']],
  ['KB-ANALYSIS-06', ['export company report']],
]);
// Make small wording differences comparable without a separate search library.
const wordForms = new Map([
  ['analyses', 'analysis'], ['creating', 'create'], ['created', 'create'],
  ['calendarize', 'calendarization'], ['calendarized', 'calendarization'],
  ['developer', 'devtool'], ['devtools', 'devtool'], ['validity', 'valid'], ['invalid', 'valid'],
  ['enter', 'entry'], ['entered', 'entry'],
  ['exporting', 'export'], ['importing', 'import'],
]);

// Compare complete example questions, keeping words like "what" and "VERIFI".
function normalizeQuestion(text: string): string {
  return text.normalize('NFKC').toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// A single exact example gets first priority. A tie goes through the regular search.
function findIntentMatch(prompt: string, records: readonly KbRecord[]): KbRecord | undefined {
  const question = normalizeQuestion(prompt);
  if (!question) {
    return undefined;
  }

  // Keep words such as "what" and "VERIFI" when comparing whole questions.
  const matches = records.filter(record => {
    const examples = record.id === 'KB-SETUP-01'
      ? [...record.intents, ...overviewAliases]
      : record.intents;
    return examples.some(example => normalizeQuestion(example) === question);
  });

  return matches.length === 1 ? matches[0] : undefined;
}

// Split a question into searchable words and combine common plural and verb forms.
function tokens(text: string): string[] {
  const words = normalizeQuestion(text.replace(/[’']s\b/g, '')).split(' ').filter(Boolean);
  return words.filter(word => !stopWords.has(word)).map(word => {
    const singular = word.length > 4 && word.endsWith('ies') ? word.slice(0, -3) + 'y'
      : word.length > 3 && word.endsWith('s') && !/(ss|is|us|as)$/.test(word) ? word.slice(0, -1)
      : word;
    return wordForms.get(word) ?? wordForms.get(singular) ?? singular;
  });
}

// Combine whole keyword matches with the best overlap against a title or example question.
function relevanceScore(promptTokens: string[], record: KbRecord): number {
  const queryTerms = new Set(promptTokens);
  const query = ' ' + promptTokens.join(' ') + ' ';
  const keywords = [...record.keywords, ...(searchAliases.get(record.id) ?? [])];
  const keywordScore = keywords.reduce((score, keyword) => {
    const terms = tokens(keyword);
    if (!terms.length || !query.includes(' ' + terms.join(' ') + ' ')) {
      return score;
    }
    return score + (terms.length > 1 ? 4 : broadTerms.has(terms[0]) ? 0.5 : 2);
  }, 0);

  // Reward a higher share of the title or example being present in the question.
  const bestMetadataMatch = Math.max(...[record.title, ...record.intents].map(phrase => {
    const terms = [...new Set(tokens(phrase))];
    const hits = terms.filter(word => queryTerms.has(word));
    if (!terms.length || !hits.length) {
      return 0;
    }
    const weight = hits.reduce((sum, word) => sum + (broadTerms.has(word) ? 0.4 : 1), 0);
    return 3 * weight * hits.length / terms.length;
  }));

  // "Which type" refers to analysis types only when the question is about analysis.
  const analysisType = record.id === 'KB-ANALYSIS-02' && queryTerms.has('analysis')
    && queryTerms.has('type') ? 4 : 0;
  return keywordScore + bestMetadataMatch + analysisType;
}

// Give a directly requested record ID priority, then sort by relevance.
function rankRecords(prompt: string, records: readonly KbRecord[]): { record: KbRecord; score: number }[] {
  const promptTokens = tokens(prompt);
  const citedIds = new Set(prompt.toUpperCase().match(/\bKB-[A-Z]+-\d+\b/g) ?? []);
  return records
    .map(record => ({
      record,
      score: citedIds.has(record.id) ? 20 : relevanceScore(promptTokens, record),
    }))
    .sort((a, b) => b.score - a.score);
}
