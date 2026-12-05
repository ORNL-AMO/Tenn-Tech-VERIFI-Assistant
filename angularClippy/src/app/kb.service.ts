import { Injectable } from '@angular/core';

import { findRelevantRecords, parseCorpus, type KbRecord } from './kb-retrieval';

@Injectable({ providedIn: 'root' })
export class Kb {
  private records?: Promise<KbRecord[]>;

  async load(): Promise<readonly KbRecord[]> {
    // A failed fetch can be retried on the next message.
    this.records ??= this.fetchRecords().catch(error => {
      this.records = undefined;
      throw error;
    });
    return this.records;
  }

  async findRecords(prompt: string): Promise<KbRecord[]> {
    return findRelevantRecords(prompt, await this.load());
  }

  private async fetchRecords(): Promise<KbRecord[]> {
    const response = await fetch('knowledge-base/starter-corpus.md');
    if (!response.ok) {
      throw new Error(`Corpus fetch failed: ${response.status}`);
    }

    const records = parseCorpus(await response.text());
    if (!records.length) {
      throw new Error('The starter corpus has no usable reviewed records.');
    }
    return records;
  }
}
