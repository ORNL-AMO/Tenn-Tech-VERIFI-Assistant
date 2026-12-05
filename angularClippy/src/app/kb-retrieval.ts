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

export function parseCorpus(markdown: string): KbRecord[] {
  const records: KbRecord[] = [];
  let category = '';

  for (const block of markdown.split(/^## /m).slice(1)) {
    const heading = block.split('\n')[0].trim();
    const recordHeading = heading.match(/^(KB-[A-Z]+-\d+)\s+—\s+(.+)$/);
    if (!recordHeading) {
      category = heading;
      continue;
    }

    const [header, ...subsections] = block.split(/^### /m);
    const metadata = new Map(
      Array.from(header.matchAll(/^- \*\*([^*]+):\*\*[^\S\r\n]*(.*)$/gm), ([, key, value]) =>
        [key.trim().toLowerCase(), value.trim()] as const),
    );
    const sections = new Map<string, string>();
    for (const section of subsections) {
      const endOfHeading = section.indexOf('\n');
      if (endOfHeading >= 0) {
        sections.set(section.slice(0, endOfHeading).trim().toLowerCase(),
          section.slice(endOfHeading + 1).trim());
      }
    }

    const status = metadata.get('status') ?? '';
    const answer = sections.get('customer-reviewed answer');
    if (status.toLowerCase() !== 'reviewed' || !answer) {
      continue;
    }

    records.push({
      id: recordHeading[1],
      title: recordHeading[2],
      category,
      status,
      appliesTo: metadata.get('applies to') ?? '',
      intents: Array.from((metadata.get('user intents') ?? '').matchAll(/[“"]([^”"]+)[”"]/g),
        ([, intent]) => intent.trim()),
      keywords: (metadata.get('keywords') ?? '').split(',').map(keyword => keyword.trim()).filter(Boolean),
      safety: metadata.get('safety') ?? 'Normal',
      answer,
      limitations: sections.get('limitations'),
      warning: sections.get('required warning'),
      sources: Array.from((sections.get('sources') ?? '').matchAll(/\]\(([^)]+)\)/g),
        ([, source]) => source),
    });
  }

  return records;
}

const stopWords = new Set(
  'a an and are as at be by can could do does for from has have how i in is it me my of on or should that the their this to use us verifi was what when where which why will with would you your'.split(' '),
);
const broadTerms = new Set('account analysis backup company data facility group meter report utility unit'.split(' '));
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
const wordForms = new Map([
  ['analyses', 'analysis'], ['creating', 'create'], ['created', 'create'],
  ['calendarize', 'calendarization'], ['calendarized', 'calendarization'],
  ['developer', 'devtool'], ['devtools', 'devtool'], ['validity', 'valid'], ['invalid', 'valid'],
  ['enter', 'entry'], ['entered', 'entry'],
  ['exporting', 'export'], ['importing', 'import'],
]);

function normalizeIntent(text: string): string {
  return text.normalize('NFKC').toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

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

function tokens(text: string): string[] {
  const words = text.toLowerCase().normalize('NFKC').replace(/[’']s\b/g, '').match(/[a-z0-9]+/g) ?? [];
  return words.filter(word => !stopWords.has(word)).map(word => {
    const singular = word.length > 4 && word.endsWith('ies') ? word.slice(0, -3) + 'y'
      : word.length > 3 && word.endsWith('s') && !/(ss|is|us|as)$/.test(word) ? word.slice(0, -1)
      : word;
    return wordForms.get(word) ?? wordForms.get(singular) ?? singular;
  });
}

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

export function findRelevantRecords(prompt: string, records: readonly KbRecord[]): KbRecord[] {
  const intentMatch = findIntentMatch(prompt, records);
  if (intentMatch) {
    return [intentMatch];
  }

  return rankRecords(prompt, records)
    .filter(match => match.score >= 2)
    .slice(0, 3)
    .map(match => match.record);
}

export function findFallbackRecord(prompt: string, records: readonly KbRecord[]): KbRecord | undefined {
  const intentMatch = findIntentMatch(prompt, records);
  if (intentMatch) {
    return intentMatch;
  }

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
