import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTranscriber } from './transcriber';

describe('createTranscriber', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is disabled instead of throwing when its provider is not configured', () => {
    expect(createTranscriber({})).toBeUndefined();
  });

  it.each([
    [' hola ', 'hola'],
    ['  ', ''],
  ])('transcribes Ogg audio and trims %j', async (text, expected) => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(Response.json({ text }));
    vi.stubGlobal('fetch', fetch);
    const transcribe = createTranscriber({ OPENAI_API_KEY: 'k' })!;
    expect(await transcribe(new Uint8Array([1, 2]))).toBe(expected);
    const [[url, request]] = fetch.mock.calls;
    expect(url).toBe('https://api.openai.com/v1/audio/transcriptions');
    expect(request).toMatchObject({
      method: 'POST',
      headers: { Authorization: 'Bearer k' },
    });
    const body = request?.body as FormData;
    expect(body.get('model')).toBe('gpt-transcribe');
    const file = body.get('file') as File;
    expect(file.type).toBe('audio/ogg');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(
      new Uint8Array([1, 2]),
    );
  });

  it('rejects an unsuccessful transcription request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(null, { status: 429 })),
    );
    const transcribe = createTranscriber({ OPENAI_API_KEY: 'k' })!;
    await expect(transcribe(new Uint8Array([1]))).rejects.toThrow('HTTP 429');
  });
});
