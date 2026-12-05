import { Injectable } from '@angular/core';

//Interfaces = object blueprints
//This should be in the same format as starter-corpus.md
export interface KbRecord {
  id: string;
  title: string;
  category: string;
  status: string;
  appliesTo: string;
  intents: string[];
  keywords: string[];
  safety: string;
  answer: string;
  limitations?: string;
  warning?: string;
  sources: string[];
}

@Injectable({ providedIn: 'root' })
export class Kb {
  //Load in the corpus.md
  private readonly CORPUS_URL = 'knowledge-base/starter-corpus.md';

  //Goal of records is to split the entire corpus into chunks
  private records: KbRecord[] = [];
  private loaded = false;
  // Share an in-flight download. A failed download can be retried on the next question.
  private loading?: Promise<void>;

  //Load in the markdown file
  async load(): Promise<void> {
    //return if kb is already loaded
    if (this.loaded) {
      return;
    }

    this.loading ??= this.loadMarkdown().finally(() => {
      this.loading = undefined;
    });
    await this.loading;
  }

  private async loadMarkdown(): Promise<void> {
    //otherwise, load kb
    const res = await fetch(this.CORPUS_URL);
    if (!res.ok) {
      throw new Error(
        `Corpus fetch failed: ${res.status} ${res.statusText} (${this.CORPUS_URL})`
      );
    }

    //raw text from md file
    const markdown = await res.text();

    //parse markdown file then set loaded as true
    this.records = this.parseMarkdown(markdown);
    if (!this.records.length) {
      throw new Error('The starter corpus has no usable reviewed records.');
    }
    this.loaded = true;
  }

  //Record Getter
  getRecords(): readonly KbRecord[] {
    return this.records;
  }

  private parseMarkdown(md: string): KbRecord[] {
    //split md into blocks -- each block starts at '## KB-' until next '## ' or eof
    // Normalize Windows line endings so the heading and paragraph splits work on either platform.
    const blocks = md.replace(/\r\n/g, '\n').split(/^## /m).slice(1);

    const records: KbRecord[] = [];
    let category = '';

    for (const block of blocks) {
      //first line of block should always be the heading
      const heading = block.split('\n')[0].trim();

      //match for 'KB-XXXX-## - Title' ...matches separated by () within regex!
      //\s+—\s+ -> separator (white space or em dash)
      const recMatch = heading.match(/^(KB-[A-Z]+-\d+)\s+—\s+(.+)$/);

      //if it aint a kb title then it has to be a category heading
      if (!recMatch) {
        category = heading;
        continue;
      }

      //(KB-[A-Z]+-\d+) -> KB-XXXX-## -> recMatch[1]
      const id = recMatch[1];
      //(.+) -> Whatever is after separator (Title) -> recMatch[2]
      const title = recMatch[2];

      /*

      ## KB-SETUP-02 — First startup

      THIS PART:
        - **Status:** Reviewed
        - **Applies to:** VERIFI v0; web and desktop
        - **User intents:** “I just opened VERIFI. What should I do first?”, “Can I start from a backup or sample data?”
        - **Keywords:** welcome, first time, create account, backup, sample data, contact
        - **Safety:** Normal

          m[0] -> "- **Status:** Reviewed"
          m[1] -> "Status"
          m[2] -> "Reviewed"

          recView["status"] = "Reviewed"

      */
      // Read the original "Key: Value" fields above the answer subsections.
      const header = block.split(/^### /m, 1)[0];
      const recView: Record<string, string> = {};
      for (const m of header.matchAll(/^- \*\*([^*]+):\*\*[ \t]*(.*)$/gm)) {
        recView[m[1].trim().toLowerCase()] = m[2].trim();
      }

      /*
      ### Customer-reviewed answer

      blah blah blah
      blah blah blah

          m[0] -> the whole thing
          m[1] -> ### customer-reviewed answer
          m[2] -> \nblah blah blah blah blah blah

          subs["customer-reviewed answer"] = "blah blah blah blah blah blah"
      */
      const subs: Record<string, string> = {};
      // The old $ could stop at any line because of the m flag. Stop at the next
      // ### heading or the real end of the block so we keep the full answer and warnings.
      for (const m of block.matchAll(/^### (.+)\n([\s\S]*?)(?=\n### |(?![\s\S]))/gm)) {
        subs[m[1].trim().toLowerCase()] = m[2].trim();
      }

      /*
      “I just opened VERIFI. What should I do first?”, “Can I start from a backup or sample data?”

        it1:
          m[0] -> ""I just opened VERIFI. What should I do first?""
          m[1] -> "I just opened VERIFI. What should I do first?"

          intents.push("I just opened VERIFI. What should I do first?")
        it2:
          m[1] -> "Can I start from a backup or sample data?"

          intents.push("Can I start from a backup or sample data?")

        intents = ["I just opened VERIFI. What should I do first?", "Can I start from a backup or sample data?"]

      */
      const intents: string[] = [];
      for (const m of (recView['user intents'] ?? '').matchAll(/[“"]([^”"]+)[”"]/g)) {
        intents.push(m[1].trim());
      }

      //split the values from recView['keywords]' so that they're separated by commas and make sure to only capture nonempty string (doesnt account for empty items or trailing commas)
      /*
        [
          "welcome",
          "first time",
          "create account",
          "backup",
          "sample data",
          "contact"
        ]
      */
      const keywords = (recView['keywords'] ?? '').split(',').map(s => s.trim()).filter(s => s.length > 0);

      /*
      [VERIFI User Guide, PDF pages 14–15](../reference/VERIFI-user-guide.pdf#page=14)

        m[0] -> "](../reference/VERIFI-user-guide.pdf#page=14)"
        m[1] -> "../reference/VERIFI-user-guide.pdf#page=14"

        sources.push("../reference/VERIFI-user-guide.pdf#page=14")

      */
      const sources: string[] = [];
      for (const m of (subs['sources'] ?? '').matchAll(/\]\(([^)]+)\)/g)) {
        sources.push(m[1]);
      }

      //after parsing, build the record
      const record: KbRecord = {
        id,
        title,
        category,
        status: recView['status'] ?? '',
        appliesTo: recView['applies to'] ?? '',
        intents,
        keywords,
        safety: recView['safety'] ?? 'Normal',
        answer: subs['customer-reviewed answer'] ?? '',
        limitations: subs['limitations'],
        warning: subs['required warning'],
        sources,
      };

      //only store the record if its been reviewed... which i think SHOULD actually be all of them?
      //...but im keeping this here just in case another rule is added in the future and it hasnt been reviewed yet
      if (record.status.toLowerCase() === 'reviewed' && record.answer) {
        records.push(record);
      }
    }

    return records;
  }

  // Load the reviewed records, then match the user's prompt against the starter corpus.
  async findRecords(prompt: string): Promise<KbRecord[]> {
    await this.load();
    const records = this.getRecords();
    const intentMatch = findIntentMatch(prompt, records);
    if (intentMatch) {
      return [intentMatch];
    }

    // Send at most three relevant records so the model has a small source context.
    return rankRecords(prompt, records)
      .filter(match => match.score >= 2)
      .slice(0, 3)
      .map(match => match.record);
  }

  // Only show an excerpt if one record is a clear match. A weak match is never a factual answer.
  findFallbackRecord(prompt: string, records: readonly KbRecord[]): KbRecord | undefined {
    const intentMatch = findIntentMatch(prompt, records);
    if (intentMatch) {
      return intentMatch;
    }

    // A record explicitly named by its ID, title, or example question can be used verbatim.
    const query = ' ' + tokens(prompt).join(' ') + ' ';
    const ids = new Set(prompt.toUpperCase().match(/\bKB-[A-Z]+-\d+\b/g) ?? []);
    const explicit = records.filter(record => {
      return ids.has(record.id) || [record.title, ...record.intents].some(phrase => {
        const terms = tokens(phrase);
        return terms.some(word => !broadTerms.has(word)) && query.includes(' ' + terms.join(' ') + ' ');
      });
    });
    if (explicit.length) {
      return explicit.length === 1 ? explicit[0] : undefined;
    }

    const [best, runnerUp] = rankRecords(prompt, records);
    // Require multiple matching signals and a clear lead before showing a record verbatim.
    if (best && best.score >= 9 && best.score - (runnerUp?.score ?? 0) >= 3) {
      return best.record;
    }
    return undefined;
  }

  // Use a reviewed reply before asking the model about destructive actions or unsupported calculations.
  directAnswer(prompt: string): string | undefined {
    const question = prompt.toLowerCase();
    const deleting = /\b(?:delet(?:e|ing)|remov(?:e|ing)|wip(?:e|ing)|clear(?:ing)?|eras(?:e|ing)|reset(?:ting)?)\b/.test(question);
    const storage = /\b(?:storages?|caches?|site data|browser data)\b/.test(question);
    const uninstalling = /\buninstall(?:ing)?\b/.test(question);
    if (uninstalling || (deleting && (storage || /\baccounts?\b/.test(question)))) {
      const ids = storage ? ['KB-NAV-06', 'KB-SETUP-04'] : ['KB-SETUP-04'];
      return this.reviewedReply(
        'That action can permanently remove locally stored VERIFI data. Avoid it as routine troubleshooting. ' +
        'First create and verify a backup. If you can’t create a backup or the issue persists, collect any available error details and contact VERIFI support.',
        ids,
      );
    }

    // An outlier flag by itself is never a reason to delete a reading.
    if (deleting && /\boutliers?\b/.test(question)) {
      return this.reviewedReply(
        'Do not delete a reading solely because VERIFI flagged it. The flag is informational. ' +
        'MAD (median absolute deviation) is a median-based check. Confirm the original reading, units, dates, and trends before making changes.',
        ['KB-DATA-05'],
      );
    }

    // The corpus does not supply an authoritative savings formula.
    if (/\bsavings?\b/.test(question) && /\b(?:formulas?|equations?)\b|\bhow\b.*\bcalculat(?:e|es|ed|ing)\b/.test(question)) {
      return this.reviewedReply(
        'The starter corpus does not contain an authoritative VERIFI savings formula. ' +
        'I need customer-reviewed calculation documentation to give an equation or work through an example.',
        ['KB-ANALYSIS-06'],
      );
    }

    // A wrong-looking result needs the user's actual records and settings to diagnose.
    if (/\b(?:my|our)\b/.test(question) && /\b(?:savings?|results?)\b/.test(question)
        && /\b(?:wrong|incorrect|off|unexpected|different)\b/.test(question)) {
      return this.reviewedReply(
        'I can’t determine the cause or confirm that the result is wrong without the relevant data and settings. ' +
        'What analysis type are you using, and what are the baseline and report years? ' +
        'Which units and predictors did you use, and did VERIFI show any validation messages? ' +
        'Compare the raw readings and dates against the source data and check for duplicate periods before changing anything.',
        ['KB-NAV-05'],
      );
    }

    return undefined;
  }

  // Cite these fixed replies only if every supporting record was actually loaded.
  private reviewedReply(answer: string, ids: string[]): string {
    return ids.every(id => this.records.some(record => record.id === id)) ?
      answer + ' ' + ids.map(id => `[${id}]`).join(' ') : INSUFFICIENT_EVIDENCE;
  }

  // Reject model replies that cite nothing, cite an unknown record, or decline to answer.
  validateReply(reply: string, records: readonly KbRecord[]): string {
    const answer = reply.trim();
    const ids = new Set(
      Array.from(answer.matchAll(/\[(KB-[A-Z]+-\d+)\]/g), ([, id]) => id),
    );
    const citations = records.filter(record => ids.has(record.id));
    if (!ids.size || citations.length !== ids.size || answer.includes('INSUFFICIENT_EVIDENCE')) {
      return INSUFFICIENT_EVIDENCE;
    }

    // Add the reviewed warnings even if the model left them out.
    const warnings = citations
      .filter(record => record.warning)
      .map(record => `Warning [${record.id}]: ${record.warning}`);
    return [answer, ...warnings].join('\n\n');
  }

  // Show the reviewed text directly with its warning and source when the model cannot help.
  formatReviewedExcerpt(record: KbRecord): string {
    // Chat displays plain text, so remove inline Markdown formatting markers.
    const answer = record.answer.replace(/\*\*([^*]+)\*\*|`([^`]+)`/g, (_, bold, code) => bold ?? code);
    const excerpt = [answer];
    if (record.warning) {
      excerpt.push(`Warning: ${record.warning}`);
    }
    excerpt.push(`Source: [${record.id}]`);
    return excerpt.join('\n\n');
  }
}

export const INSUFFICIENT_EVIDENCE =
  'I don’t have enough information in the reviewed VERIFI starter corpus to answer that. ' +
  'Can you tell me which VERIFI screen, setting, or workflow you’re asking about?';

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
function normalizeIntent(text: string): string {
  return text.normalize('NFKC').toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// A single exact example gets first priority. A tie goes through the regular search.
function findIntentMatch(prompt: string, records: readonly KbRecord[]): KbRecord | undefined {
  const question = normalizeIntent(prompt);
  if (!question) {
    return undefined;
  }

  // Keep words such as "what" and "VERIFI" when comparing whole questions.
  const matches = records.filter(record => {
    const examples = record.id === 'KB-SETUP-01'
      ? [...record.intents, ...overviewAliases]
      : record.intents;
    return examples.some(example => normalizeIntent(example) === question);
  });

  return matches.length === 1 ? matches[0] : undefined;
}

// Split a question into searchable words and combine common plural and verb forms.
function tokens(text: string): string[] {
  const words = text.toLowerCase().normalize('NFKC').replace(/[’']s\b/g, '').match(/[a-z0-9]+/g) ?? [];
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

  return keywordScore + bestMetadataMatch;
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
