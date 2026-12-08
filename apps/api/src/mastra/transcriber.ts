import { Logger } from '@nestjs/common';
import type { LlmEnv } from '../config/llm.config';

export type Transcribe = (audio: Uint8Array | ArrayBuffer) => Promise<string>;

export function createTranscriber(env: LlmEnv): Transcribe | undefined {
  const apiKey = env.OPENAI_API_KEY;
  if (!apiKey) {
    new Logger('Transcriber').warn(
      'Voice notes disabled: OPENAI_API_KEY is missing',
    );
    return undefined;
  }
  return async (audio) => {
    if (!audio.byteLength) return '';
    if (audio.byteLength > 25_000_000)
      throw new Error('Audio exceeds the 25 MB transcription limit');
    const body = new FormData();
    body.set('model', 'gpt-transcribe');
    const bytes = audio instanceof Uint8Array ? Uint8Array.from(audio) : audio;
    body.set('file', new Blob([bytes], { type: 'audio/ogg' }), 'voice.ogg');
    const response = await fetch(
      'https://api.openai.com/v1/audio/transcriptions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body,
      },
    );
    if (!response.ok)
      throw new Error(`OpenAI transcription failed (HTTP ${response.status})`);
    const { text } = (await response.json()) as { text?: unknown };
    if (typeof text !== 'string')
      throw new Error('OpenAI transcription did not return text');
    return text.trim();
  };
}
