import { Component, signal, inject, OnDestroy } from '@angular/core';
import { CreateMLCEngine, MLCEngine, ChatCompletionMessageParam, InitProgressReport } from "@mlc-ai/web-llm";

//Angular materials style imports 
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';

//Dev Team's imports 
import { Kb, KbRecord } from './kb.service'; 

//UPDATE (10/15/2026): Ok, so some analysis from Liebel's work has been done and we can use signal instead. ChangeDetectorRef was the older solution 
//signal instead is like built-in tracking where you would use to have to tell ChangeDetector to manually go find it 
//i think liebel used readonlys as a formal documentation thing, but i also looked up that its specifically for non-changing values

@Component({
  selector: 'app-root',
  imports: [    
      MatButtonModule,
      MatIconModule,
      MatListModule,
      MatFormFieldModule,
      MatInputModule,
      MatProgressBarModule,
    ],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App implements OnDestroy{ 
  //note that signal syntax has = signal and NOT : signal, the type that will be signaled should be encapsed in <>
  readonly userMessage = signal<string>('');
  readonly isLoading = signal<boolean>(true);
  readonly loadingMessage = signal<string>('Loading model into browser history...')

  //im just going to add the KB records in manually as part of css/html
  readonly retrievedRecords = signal<Record<number, string[]>>({});

  //First item in messages will be assistant's first greeting..
  readonly messages = signal<ChatCompletionMessageParam[]>([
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
    if (!prompt || !this.engine || this.isLoading()){
      return;
    }

    //Clear user input and lock UI
    this.userMessage.set('');
    this.isLoading.set(true);

    //the LM is streaming its response so if its saying something like "Hello there!" its actually -> "Hello" -> "there" -> "!" and just keeps going 
    const botMessageIndex = this.messages().length + 1;

    //limit to the past 4 messages 
    const previousMessages = this.messages().slice(1).slice(-4);

    //append both user and assistant responses to messages array 
    this.messages.update(m => [
      ...m,
      { role: 'user', content: prompt },
      { role: 'assistant', content: '' }
    ])

    try {
      //find best matches for user prompt
      const records = (await this.findRecords(prompt))
        .filter(record => record.answer.trim())
      
      //show console log for debugging
      console.log('Retrieved KB IDs:', records.map(record => record.id));
      console.table(records.map(record => ({
        id: record.id,
        title: record.title,
        safety: record.safety,
        warning: record.warning,
        limitations: record.limitations,
      })))

      //if no records are found dont make stuff up!!!!!
      if (records.length === 0) {
        this.messages.update(m =>
          m.map((msg, i) =>
            i === botMessageIndex
              ? {
                  ...msg,
                  content: 'I could not find a relevant reviewed record. Could you rephrase your question?'
                }
              : msg
          )
        );

        //keep track of the shown record from assistant message
        this.retrievedRecords.update(references => ({
          ...references,
          [botMessageIndex]: records.map(record => record.id),
        }));

        return;
      }
      
      //convert matching records into full blocks
      const context = records.map(record => [
        `[${record.id}] ${record.title}`, 
        `Reviwed Reference Information: ${record.answer}`,
        `Safety guidance: ${record.safety}`,
        record.limitations ? `Internal limitation instructions (don't tell the user this): ${record.limitations}` : '', //adds a limitations line if applicable otherwise empty line
        record.warning ? `Required user-facing warning: ${record.warning}` : '', //adds a warning line if applicable otherwise empty line
      ].filter(Boolean).join('\n')).join('\n\n');

      //slotted historyForApi back but this time with system adding in context from kb record matching
      const historyForApi: ChatCompletionMessageParam[] = [
        {
          role: 'system',
          content: [
            'You are the VERIFI assistant. You are to answer user requests using reviewed KB records.',
            'Follow each record’s limitations and safety guidance.',
            'Use the reviewed records for factual claims about VERIFI.',
            'Answer using only the reviewed reference information.',
            'Follow internal instructions (limitations) without telling the user.',
            'Do not invent facts or requirements outside of reviewed records.',
            'Include required user-facing warnings when applicable',
            'If several records are needed, combine only their relevant information.',
            'Do not add requirements, procedures, diagnoses, or calculations absent from the records.',
            'Never invent an undocumented VERIFI formula or calculated example.',
            'Do not recommend deleting application storage as a troubleshooting fix.',
            'End with a separate line: Source: [RECORD-ID], using only the supplied records that support the answer.',
            'Include any required warning that applies to the answer.',
            'If the records do not support an answer, say so or ask for clarification.',
            'Use short paragraphs and numbered steps when appropriate. Do not use ** markers.',
            'Format steps and options as numbered lists, with each item on a new line.',
            'Use a blank line between paragraphs.',
            'When one reviewed record directly answers the question, reproduce its answer verbatim, preserving its wording, numbered lists, and line breaks.',
            'If the record also includes unrelated information, use only the relevant portion.',
            'If answering requires multiple records, combine their relevant information clearly without inventing facts.',
            'Include any required user-facing warning.',
            'Reviewed records: ',
            context,
          ].join('\n\n'),
        },
        ...previousMessages,
        { role: 'user', content: prompt },
      ];

      const chunks = await this.engine.chat.completions.create({
        messages: historyForApi, //THIS USED TO BE this/messages BUT THAT JUST HAS THE EMPTY PLACEHOLDER^^^^^^
        temperature: 0.1,
        max_tokens: 256,
        stream: true,
        stream_options: { include_usage: true },
      });

      let reply = "";

      for await (const chunk of chunks) {
        reply += chunk.choices[0]?.delta?.content || "";
        this.messages.update(m =>
          m.map((msg, i) => i === botMessageIndex ? { ...msg, content: reply } : msg)
        );

      }
      
      console.log(JSON.stringify(reply));
      console.log('Corpus answer:', JSON.stringify(records[0]?.answer));
      
    } catch (err) {
      console.error(err);
      this.messages.update(m =>
        m.map((msg, i) =>
          i === botMessageIndex ? { ...msg, content: 'Error generating response.' } : msg
        )
      );
    } finally {
      this.isLoading.set(false);
    }

  }

  //load KB and use user's prompt to match relevant records (currently only with keywords in mind)
  //TO IMPLEMENT: numerical scoring system instead of just straight matching, add in intents
  //reminder to everyone who hasnt webdev'd that async/awaits that are expecting a return will be a Promise type
  async findRecords (prompt: string): Promise<KbRecord[]> {
    await this.kb.load();
    const records = this.kb.getRecords();
    const lookup = this.fixText(prompt);

    //fixed matchedRecords into an a more specific {record + score} array
    const matches: {record: KbRecord; score: number}[] = []
     
    for (const record of records){

      let score = 0;

      //iterate through each keyword in the records to see if match
      for (const keyword of record.keywords){
        const matchKey = this.fixText(keyword);

        //if keyword is found in a specific record, that record gets +1 score per keyword 
        if (lookup.includes(matchKey)){
          score += 1;
        }
      }

      //iterate through each intent in the records to see if match
      for (const intent of record.intents){

        //if intent is found in a specific record, that record gets a +3 score (as i think intent should weigh more than kw)
        if (lookup === this.fixText(intent)){
          score += 3;
          break;
        }
      }

      //push any records that have either matching kw and or intents into matches along with score
      if (score > 0){
        matches.push({record, score})
      }
    }

    return matches
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map(match => match.record);
  }

  //remove punctuation make everything lowercase normalize whitspace good gracious
  fixText(text: string): string {
    return text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
}

