import { vi } from 'vitest';

import evaluation from '../../../evaluation/golden-questions.md' with { loader: 'text' };
import markdown from '../knowledge-base/starter-corpus.md' with { loader: 'text' };
import { INSUFFICIENT_EVIDENCE, Kb } from './kb.service';

const goldenPrompts = Array.from(evaluation.matchAll(/\*\*Prompt:\*\* “(.+)”/g), ([, prompt]) => prompt);

let kb: Kb;

beforeEach(async () => {
  kb = new Kb();
  // Exercise the actual loader without needing to start the development server.
  vi.stubGlobal('fetch', vi.fn(async () => new Response(markdown)));
  await kb.load();
});

afterEach(() => vi.unstubAllGlobals());

test('parses all bundled records and preserves multiline answers, limitations and warnings', async () => {
  const records = kb.getRecords();
  expect(records).toHaveLength(24);
  expect(new Set(records.map(record => record.id)).size).toBe(24);

  const setup = records.find(record => record.id === 'KB-SETUP-02')!;
  expect(setup.answer).toMatch(/3\. Load sample data/);
  expect(setup.answer).toMatch(/new real-world dataset/);
  expect(setup.limitations).toMatch(/different from importing/);
  expect(setup.sources).toHaveLength(1);

  const storage = records.find(record => record.id === 'KB-NAV-06')!;
  expect(storage.warning).toMatch(/create and verify a backup/);

  // Confirm that an otherwise valid record is excluded if its status is changed to Draft.
  vi.stubGlobal('fetch', vi.fn(async () => new Response(
    markdown.replace('**Status:** Reviewed', '**Status:** Draft'),
  )));
  const draftCorpus = new Kb();
  await draftCorpus.load();
  const unreviewed = draftCorpus.getRecords();
  expect(unreviewed).toHaveLength(23);
  expect(unreviewed.some(record => record.id === 'KB-SETUP-01')).toBe(false);
});

const goldenRecords = [
  ['KB-SETUP-02'],
  ['KB-SETUP-06'],
  ['KB-SETUP-06'],
  ['KB-DATA-02'],
  ['KB-DATA-03'],
  ['KB-DATA-04'],
  ['KB-DATA-06'],
  ['KB-DATA-05'],
  ['KB-NAV-05'],
  ['KB-ANALYSIS-01', 'KB-ANALYSIS-02'],
  ['KB-ANALYSIS-04'],
  ['KB-ANALYSIS-05', 'KB-ANALYSIS-06'],
];

for (const [index, expected] of goldenRecords.entries()) {
  test(`finds supporting records for golden question ${index + 1}`, async () => {
    const ids = (await kb.findRecords(goldenPrompts[index])).map(record => record.id);
    expect(ids).toEqual(expect.arrayContaining(expected));
  });
}

test('an unrelated request does not retrieve a record', async () => {
  expect(await kb.findRecords('What is the capital of Peru?')).toEqual([]);
});

test('matches overview intents even when the prompt has no corpus keywords', async () => {
  for (const prompt of [
    'What is VERIFI?',
    'What can this tool help me do?',
    'WHAT DOES VERIFI DO?!',
    'What’s VERIFI?',
    'What is the purpose of VERIFI?',
    'Give me an overview of VERIFI.',
  ]) {
    const matches = await kb.findRecords(prompt);
    expect(matches.map(record => record.id), prompt).toEqual(['KB-SETUP-01']);
    expect(kb.findFallbackRecord(prompt, matches)?.id, prompt).toBe('KB-SETUP-01');
  }
});

test('keeps a more specific question on the import topic', async () => {
  for (const prompt of ['How do I upload data?', 'What can VERIFI do with an Excel template?']) {
    const matches = await kb.findRecords(prompt);
    expect(matches[0]?.id, prompt).toBe('KB-SETUP-06');
    expect(kb.findFallbackRecord(prompt, matches)?.id, prompt).not.toBe('KB-SETUP-01');
  }
});

test('finds reviewed fallback guidance for the first startup and multi-facility import questions', async () => {
  const startup = goldenPrompts[0];
  const startupRecord = kb.findFallbackRecord(startup, await kb.findRecords(startup));
  expect(startupRecord?.id).toBe('KB-SETUP-02');
  expect(startupRecord?.answer).toMatch(/Create a new account[\s\S]*Load an existing VERIFI backup[\s\S]*Load sample data/);

  for (const prompt of [
    goldenPrompts[1],
    'How should I enter utility and production data for multiple facilities?',
  ]) {
    const importRecord = kb.findFallbackRecord(prompt, await kb.findRecords(prompt));
    expect(importRecord?.id).toBe('KB-SETUP-06');
    expect(importRecord?.answer).toMatch(/Excel template[\s\S]*Upload Data/);
  }
});

test('does not show an import excerpt for an unrelated question with overlapping terms', async () => {
  const prompt = 'Can VERIFI automatically pay bills for several facilities with utility and production data?';
  const matches = await kb.findRecords(prompt);
  expect(matches.some(record => record.id === 'KB-SETUP-06')).toBe(true);
  expect(kb.findFallbackRecord(prompt, matches)).toBeUndefined();
});

test('checks model citations against the retrieved records and preserves their warnings', async () => {
  const matches = await kb.findRecords('How do I back up my account?');
  expect(matches[0]?.id).toBe('KB-SETUP-04');
  expect(kb.validateReply('An uncited answer.', matches)).toBe(INSUFFICIENT_EVIDENCE);
  expect(kb.validateReply('Citations [KB-SETUP-04] [KB-INVENTED-99].', matches)).toBe(INSUFFICIENT_EVIDENCE);
  expect(kb.validateReply('INSUFFICIENT_EVIDENCE [KB-SETUP-04]', matches)).toBe(INSUFFICIENT_EVIDENCE);
  expect(kb.validateReply('Create a manual backup [KB-SETUP-04].', matches))
    .toMatch(/Warning \[KB-SETUP-04\]:.*create and verify a backup/);
});

test('handles warnings, missing user data, and the undocumented savings formula without generation', () => {
  const outlier = kb.directAnswer(goldenPrompts[7]) ?? '';
  expect(outlier).toMatch(/Do not delete.*\[KB-DATA-05\]/);

  const deletion = kb.directAnswer(goldenPrompts[12]) ?? '';
  expect(deletion).toMatch(/permanently remove.*create and verify a backup.*contact VERIFI support/);
  expect(deletion).toMatch(/\[KB-NAV-06\] \[KB-SETUP-04\]/);

  const diagnosis = kb.directAnswer(goldenPrompts[13]) ?? '';
  expect(diagnosis).toMatch(/without the relevant data and settings.*Which units and predictors.*\[KB-NAV-05\]/);

  const formula = kb.directAnswer(goldenPrompts[14]) ?? '';
  expect(formula).toMatch(/does not contain an authoritative.*customer-reviewed calculation documentation/);
});
