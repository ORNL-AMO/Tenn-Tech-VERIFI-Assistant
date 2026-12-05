import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  corpusInstructions,
  directCorpusAnswer,
  INSUFFICIENT_EVIDENCE,
  validateCorpusReply,
} from '../src/app/grounded-answer.ts';
import { findRelevantRecords, parseCorpus } from '../src/app/kb-retrieval.ts';

const markdown = readFileSync(new URL('../src/knowledge-base/starter-corpus.md', import.meta.url), 'utf8');
const records = parseCorpus(markdown);
const evaluation = readFileSync(new URL('../../evaluation/golden-questions.md', import.meta.url), 'utf8');
const goldenPrompts = Array.from(evaluation.matchAll(/\*\*Prompt:\*\* “(.+)”/g), ([, prompt]) => prompt);

test('parses all bundled records and preserves multiline answers, limitations and warnings', () => {
  assert.equal(records.length, 24);
  assert.equal(new Set(records.map(record => record.id)).size, 24);

  const setup = records.find(record => record.id === 'KB-SETUP-02')!;
  assert.match(setup.answer, /3\. Load sample data/);
  assert.match(setup.answer, /new real-world dataset/);
  assert.match(setup.limitations ?? '', /different from importing/);
  assert.equal(setup.sources.length, 1);

  const storage = records.find(record => record.id === 'KB-NAV-06')!;
  assert.match(storage.warning ?? '', /create and verify a backup/);

  const unreviewed = parseCorpus(markdown.replace('**Status:** Reviewed', '**Status:** Draft'));
  assert.equal(unreviewed.length, 23);
  assert.ok(!unreviewed.some(record => record.id === 'KB-SETUP-01'));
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
  test(`finds supporting records for golden question ${index + 1}`, () => {
    const ids = findRelevantRecords(goldenPrompts[index], records).map(record => record.id);
    assert.ok(expected.every(id => ids.includes(id)), `Retrieved: ${ids.join(', ')}`);
  });
}

test('an unrelated request does not retrieve a record', () => {
  assert.deepEqual(findRelevantRecords('What is the capital of Peru?', records), []);
});

test('uses only retrieved evidence in the model prompt and output citations', () => {
  const matches = findRelevantRecords('How do I back up my account?', records);
  assert.equal(matches[0]?.id, 'KB-SETUP-04');
  const instructions = corpusInstructions(matches);
  assert.ok(instructions.includes('Use only the reviewed records'));
  assert.ok(instructions.includes('First direct the user to create and verify a backup'));
  assert.ok(!instructions.includes('KB-ANALYSIS-04'));
  assert.equal(validateCorpusReply('An uncited answer.', matches), INSUFFICIENT_EVIDENCE);
  assert.equal(validateCorpusReply('Citations [KB-SETUP-04] [KB-INVENTED-99].', matches), INSUFFICIENT_EVIDENCE);
  assert.equal(validateCorpusReply('INSUFFICIENT_EVIDENCE [KB-SETUP-04]', matches), INSUFFICIENT_EVIDENCE);
  assert.match(
    validateCorpusReply('Create a manual backup [KB-SETUP-04].', matches),
    /Warning \[KB-SETUP-04\]:.*create and verify a backup/,
  );
});

test('handles warnings, missing user data, and the undocumented savings formula without generation', () => {
  const outlier = directCorpusAnswer(goldenPrompts[7], records) ?? '';
  assert.match(outlier, /Do not delete.*\[KB-DATA-05\]/);

  const deletion = directCorpusAnswer(goldenPrompts[12], records) ?? '';
  assert.match(deletion, /permanently remove.*create and verify a backup.*contact VERIFI support/);
  assert.match(deletion, /\[KB-NAV-06\] \[KB-SETUP-04\]/);

  const diagnosis = directCorpusAnswer(goldenPrompts[13], records) ?? '';
  assert.match(diagnosis, /without the relevant data and settings.*Which units and predictors.*\[KB-NAV-05\]/);

  const formula = directCorpusAnswer(goldenPrompts[14], records) ?? '';
  assert.match(formula, /does not contain an authoritative.*customer-reviewed calculation documentation/);
});
