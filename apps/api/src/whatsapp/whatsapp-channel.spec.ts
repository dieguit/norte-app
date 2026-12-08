import { RequestContext } from '@mastra/core/request-context';
import type {
  ChannelHandler,
  SlashCommandChannelHandler,
} from '@mastra/core/channels';
import type { PostHog } from 'posthog-node';
import { describe, expect, it, vi } from 'vitest';
import { linkDistinctId, setPostHog } from '../analytics/posthog';
import { createWhatsappChannel } from './whatsapp-channel';
import type { ChatChannel } from './whatsapp.adapter.provider';
import type { OnboardingService } from '../onboarding/onboarding.service';

type HandlerArgs = Parameters<ChannelHandler>;

function setup(
  linkedUser: string | null,
  channelKey: ChatChannel['key'] = 'whatsapp',
) {
  const capture = vi.fn();
  setPostHog({ capture } as unknown as PostHog);
  const links = {
    findUserByJid: vi.fn().mockResolvedValue(linkedUser),
    issueToken: vi.fn().mockResolvedValue('tok123'),
  };
  const notifications = {
    markAnswered: vi.fn().mockResolvedValue(true),
  };
  const onboarding = {
    route: vi.fn().mockResolvedValue('agent'),
    handle: vi.fn<OnboardingService['handle']>((_userId, batch) =>
      Promise.resolve({ consumed: batch.map(({ id }) => id) }),
    ),
    isProcessed: vi
      .fn<OnboardingService['isProcessed']>()
      .mockResolvedValue(false),
  };
  const transcribe = vi.fn().mockResolvedValue('gasté 5 lucas en el súper');
  const channel = createWhatsappChannel({
    channel: { key: channelKey, adapter: {} as never },
    links,
    notifications,
    onboarding,
    transcribe,
    webAppUrl: 'https://app.norte.test',
  });
  const adapter = {
    addReaction: vi.fn().mockResolvedValue(undefined),
    removeReaction: vi.fn().mockResolvedValue(undefined),
  };
  const thread = {
    id: 'thread-1',
    adapter,
    post: vi.fn().mockResolvedValue(undefined),
  };
  const defaultHandler = vi.fn().mockResolvedValue(undefined);
  const memory = {
    listThreads: vi
      .fn()
      .mockResolvedValue({ threads: [{ id: 't1' }, { id: 't2' }] }),
    deleteThread: vi.fn().mockResolvedValue(undefined),
  };
  const getAgent = vi.fn().mockReturnValue({ getMemory: () => memory });
  const ctx = {
    mastra: { getAgent } as unknown as HandlerArgs[3]['mastra'],
    requestContext: new RequestContext(),
    signalMetadata: {},
    skipped: [] as HandlerArgs[1][],
  };
  const dm = channel.handlers!.onDirectMessage as ChannelHandler;
  const send = (
    author: { userId: string; isMe: boolean },
    text = 'hola',
    attachments: unknown[] = [],
  ) =>
    dm(
      thread as unknown as HandlerArgs[0],
      { id: 'm1', author, text, attachments } as unknown as HandlerArgs[1],
      defaultHandler,
      ctx,
    );
  const channelPost = vi.fn().mockResolvedValue(undefined);
  const slash = (command: string, isDM = true) =>
    (channel.handlers!.onSlashCommand as SlashCommandChannelHandler)(
      {
        command,
        text: '',
        // Chat SDK builds the slash channel without isDM; only the adapter knows.
        adapter: { isDM: (id: string) => id === 'telegram:42' && isDM },
        channel: { id: 'telegram:42', isDM: false, post: channelPost },
        user: { userId: 'tg-1', isMe: false },
      } as unknown as Parameters<SlashCommandChannelHandler>[0],
      defaultHandler,
      ctx,
    );
  return {
    channel,
    channelPost,
    slash,
    links,
    notifications,
    onboarding,
    thread,
    adapter,
    defaultHandler,
    ctx,
    memory,
    send,
    dm,
    capture,
    transcribe,
  };
}

describe('createWhatsappChannel', () => {
  it('does not send a replayed onboarding confirmation to the agent after completion', async () => {
    const { send, onboarding, defaultHandler } = setup('user_1');
    onboarding.isProcessed.mockResolvedValue(true);
    await send({ userId: 'jid', isMe: false }, 'Confirmo');
    expect(onboarding.isProcessed).toHaveBeenCalledWith('user_1', 'm1');
    expect(defaultHandler).not.toHaveBeenCalled();
  });

  it('uses the last unprocessed message when a replay is at the end of the agent batch', async () => {
    const { send, ctx, onboarding, defaultHandler } = setup('user_1');
    const next = {
      id: 'next',
      text: 'gasté 500',
      attachments: [],
    } as unknown as HandlerArgs[1];
    ctx.skipped.push(next);
    onboarding.isProcessed.mockImplementation((_userId, id) =>
      Promise.resolve(id === 'm1'),
    );
    await send({ userId: 'jid', isMe: false }, 'Confirmo');
    expect(defaultHandler).toHaveBeenCalledWith(expect.anything(), next);
    expect(ctx.skipped).toEqual([]);
  });

  it('forwards only unconsumed messages in the original batch order', async () => {
    const { send, ctx, onboarding, defaultHandler } = setup('user_1');
    const confirm = {
      id: 'confirm',
      text: 'Confirmo',
      attachments: [],
    } as unknown as HandlerArgs[1];
    const next = {
      id: 'next',
      text: 'gasté 500',
      attachments: [],
    } as unknown as HandlerArgs[1];
    ctx.skipped.push(confirm, next);
    onboarding.route.mockResolvedValue('onboarding');
    onboarding.handle.mockResolvedValue({ consumed: ['confirm'] });
    defaultHandler.mockImplementation((_thread, latest: HandlerArgs[1]) => {
      expect([...ctx.skipped, latest].map(({ id }) => id)).toEqual([
        'next',
        'm1',
      ]);
      return Promise.resolve();
    });
    await send({ userId: 'jid', isMe: false }, 'y pagué 1000');
    expect(defaultHandler).toHaveBeenCalledOnce();
  });

  it.each(['count', 'declared size', 'actual size'])(
    'rejects attachments over the %s limit before the machine sees them',
    async (limit) => {
      const { send, onboarding, thread, defaultHandler } = setup('user_1');
      onboarding.route.mockResolvedValue('onboarding');
      const attachment = {
        type: 'file',
        size: limit === 'declared size' ? 10_000_001 : undefined,
        fetchData: vi
          .fn()
          .mockResolvedValue(
            Buffer.alloc(limit === 'actual size' ? 10_000_001 : 0),
          ),
      };
      await send(
        { userId: 'jid', isMe: false },
        '',
        Array.from({ length: limit === 'count' ? 6 : 1 }, () => attachment),
      );
      expect(attachment.fetchData).toHaveBeenCalledTimes(
        limit === 'actual size' ? 1 : 0,
      );
      expect(thread.post).toHaveBeenCalledWith(
        expect.stringContaining('5 adjuntos'),
      );
      expect(onboarding.handle).toHaveBeenCalledWith(
        'user_1',
        [],
        expect.any(Function),
      );
      expect(defaultHandler).not.toHaveBeenCalled();
    },
  );

  it('routes a transcribed batch with fetchable files to onboarding before /reset', async () => {
    const { send, ctx, onboarding, defaultHandler, memory, adapter } =
      setup('user_1');
    onboarding.route.mockResolvedValue('onboarding');
    ctx.skipped.push({
      id: 'queued',
      text: '',
      attachments: [
        { type: 'audio', fetchData: () => Promise.resolve(Buffer.from('ogg')) },
        {
          type: 'file',
          mimeType: 'application/pdf',
          fetchData: () => Promise.resolve(new Uint8Array([7]).buffer),
        },
        { type: 'image' },
      ],
    } as HandlerArgs[1]);
    await send({ userId: 'jid', isMe: false }, '/reset');
    expect(onboarding.handle).toHaveBeenCalledWith(
      'user_1',
      [
        {
          id: 'queued',
          text: 'gasté 5 lucas en el súper',
          attachments: [
            {
              kind: 'file',
              mimeType: 'application/pdf',
              fetchData: expect.any(Function) as unknown,
            },
          ],
        },
        { id: 'm1', text: '/reset', attachments: [] },
      ],
      expect.any(Function),
    );
    const [
      {
        attachments: [file],
      },
    ] = onboarding.handle.mock.calls[0][1];
    expect(await file.fetchData()).toEqual(Buffer.from([7]));
    expect(defaultHandler).not.toHaveBeenCalled();
    expect(memory.deleteThread).not.toHaveBeenCalled();
    expect(adapter.removeReaction).toHaveBeenCalledTimes(2);
  });

  it.each(['agent', 'onboarding'])(
    'uses the agent for %s route on pass',
    async (route) => {
      const { onboarding, send, defaultHandler } = setup('user_1');
      onboarding.route.mockResolvedValue(route);
      onboarding.handle.mockResolvedValue({ consumed: [] });
      await send({ userId: 'jid', isMe: false }, 'gasté 500');
      expect(onboarding.handle).toHaveBeenCalledTimes(
        route === 'onboarding' ? 1 : 0,
      );
      expect(defaultHandler).toHaveBeenCalledOnce();
    },
  );

  it('delegates Telegram slash commands to onboarding', async () => {
    const { onboarding, slash, memory } = setup('user_1', 'telegram');
    onboarding.route.mockResolvedValue('onboarding');
    await slash('/reset');
    expect(onboarding.handle).toHaveBeenCalledWith(
      'user_1',
      [{ id: expect.any(String) as unknown, text: '/reset', attachments: [] }],
      expect.any(Function),
    );
    expect(memory.deleteThread).not.toHaveBeenCalled();
  });
  it('only handles DMs', () => {
    const { channel } = setup(null);
    expect(channel.handlers?.onMention).toBe(false);
    expect(channel.handlers?.onSubscribedMessage).toBe(false);
  });

  it('queues messages that arrive while the agent is busy', () => {
    expect(setup(null).channel.chatOptions).toMatchObject({
      concurrency: 'queue',
    });
  });

  describe.each([
    { key: 'whatsapp' as const, name: 'WhatsApp' },
    { key: 'telegram' as const, name: 'Telegram' },
  ])('gate for $key', ({ key, name }) => {
    it(`registers adapter under ${key} key`, () => {
      const { channel } = setup(null, key);
      expect(channel.adapters).toHaveProperty(key);
      expect(Object.keys(channel.adapters)).toEqual([key]);
    });

    describe('analytics', () => {
      const props = (capture: ReturnType<typeof vi.fn>, event: string) =>
        capture.mock.calls
          .map(
            ([e]) =>
              e as { event: string; distinctId: string; properties: unknown },
          )
          .filter((e) => e.event === event);

      it('tracks received messages', async () => {
        const { send, capture } = setup('user_1', key);
        await send({ userId: 'a@lid', isMe: false });
        expect(props(capture, 'bot_message_received')).toEqual([
          {
            distinctId: 'user_1',
            event: 'bot_message_received',
            properties: {
              channel: key,
              batched_count: 1,
              is_checkin_reply: true,
            },
          },
        ]);
      });

      it('still runs the agent when markAnswered fails', async () => {
        const { send, capture, notifications, defaultHandler } = setup(
          'user_1',
          key,
        );
        notifications.markAnswered.mockRejectedValue(new Error('db'));
        await send({ userId: 'a@lid', isMe: false });
        expect(defaultHandler).toHaveBeenCalledOnce();
        expect(
          props(capture, 'bot_message_received')[0].properties,
        ).toMatchObject({
          is_checkin_reply: false,
        });
      });

      it('tracks token issuance by hashed token only', async () => {
        const { send, capture } = setup(null, key);
        await send({ userId: '549111@s.whatsapp.net', isMe: false });
        expect(capture).toHaveBeenCalledWith({
          distinctId: linkDistinctId('tok123'),
          event: 'bot_link_token_issued',
          properties: { channel: key },
        });
        const payload = JSON.stringify(capture.mock.calls);
        expect(payload).not.toContain('tok123');
        expect(payload).not.toContain('549111');
      });

      it('tracks guardrail blocks', async () => {
        const { send, capture, defaultHandler } = setup('user_1', key);
        defaultHandler.mockImplementation(
          (t: { post: (m: string) => unknown }) =>
            t.post(
              '🛡️ Blocked by moderation: Content flagged for moderation. Categories: self-harm',
            ),
        );
        await send({ userId: 'a@lid', isMe: false });
        expect(props(capture, 'bot_message_blocked')[0].properties).toEqual({
          channel: key,
          reason: 'self_harm',
        });
      });

      it('tracks failed replies', async () => {
        const { send, capture, defaultHandler, channel } = setup('user_1', key);
        const config = channel.adapters[key] as {
          formatError: (e: Error) => unknown;
        };
        defaultHandler.mockImplementation(() =>
          config.formatError(new Error('boom')),
        );
        await send({ userId: 'a@lid', isMe: false });
        expect(props(capture, 'bot_reply_failed')).toHaveLength(1);
      });

      it('tracks commands', async () => {
        const { send, slash, capture } = setup('user_1', key);
        await send({ userId: 'a@lid', isMe: false }, '/reset');
        await slash('/start');
        expect(
          props(capture, 'bot_command_used').map((e) => e.properties),
        ).toEqual([
          { channel: key, command: 'reset' },
          { channel: key, command: 'help' },
        ]);
        expect(props(capture, 'bot_message_received')).toEqual([]);
      });
    });

    it('replies with a link and skips the agent for unlinked senders', async () => {
      const { send, links, thread, defaultHandler } = setup(null, key);
      await send({ userId: '123@lid', isMe: false });
      expect(links.issueToken).toHaveBeenCalledWith('123@lid');
      expect(thread.post).toHaveBeenCalledWith(
        `Para usar Norte por ${name}, vinculá tu cuenta: https://app.norte.test/link/whatsapp?token=tok123`,
      );
      expect(defaultHandler).not.toHaveBeenCalled();
    });

    it('runs the agent with the linked userId', async () => {
      const { send, defaultHandler, ctx, thread } = setup('user_1', key);
      await send({ userId: '549111@s.whatsapp.net', isMe: false });
      expect(ctx.requestContext.get('userId')).toBe('user_1');
      expect(defaultHandler).toHaveBeenCalledOnce();
      expect(thread.post).not.toHaveBeenCalled();
    });

    it.each([
      [
        '🛡️ Blocked by prompt-injection-detector: Prompt injection detected. Types: jailbreak',
        'No puedo cambiar cómo funciono',
      ],
      [
        '🛡️ Blocked by moderation: Content flagged for moderation. Categories: self-harm',
        '0800 345 1435',
      ],
      [
        '🛡️ Blocked by moderation: Content flagged for moderation. Categories: hate, harassment',
        'Prefiero que mantengamos la charla respetuosa',
      ],
      ['🛡️ Blocked by token-limiter: too long', 'No pude procesar ese mensaje'],
    ])(
      'replaces guardrail block %s with a Spanish reply',
      async (blocked, expected) => {
        const { send, defaultHandler, thread } = setup('user_1', key);
        defaultHandler.mockImplementation(
          (t: { post: (m: string) => unknown }) => t.post(blocked),
        );
        await send({ userId: 'a@lid', isMe: false });
        expect(thread.post).toHaveBeenCalledOnce();
        const posted = thread.post.mock.calls[0][0] as string;
        expect(posted).toContain(expected);
        expect(posted).not.toContain('Blocked by');
      },
    );

    it('posts normal agent replies unchanged', async () => {
      const { send, defaultHandler, thread } = setup('user_1', key);
      defaultHandler.mockImplementation((t: { post: (m: string) => unknown }) =>
        t.post('🫡'),
      );
      await send({ userId: 'a@lid', isMe: false });
      expect(thread.post).toHaveBeenCalledWith('🫡');
    });

    it('/reset deletes the user chat threads and skips the agent', async () => {
      const { send, memory, thread, defaultHandler } = setup('user_1', key);
      await send({ userId: 'a@lid', isMe: false }, ' /Reset ');
      expect(memory.listThreads).toHaveBeenCalledWith({
        filter: {
          resourceId: 'user:user_1',
          metadata: { channel_platform: key },
        },
        perPage: false,
      });
      expect(memory.deleteThread).toHaveBeenCalledWith('t1');
      expect(memory.deleteThread).toHaveBeenCalledWith('t2');
      expect(thread.post).toHaveBeenCalledWith('Listo, empezamos de cero 🧭');
      expect(defaultHandler).not.toHaveBeenCalled();
    });

    it('/reset from unlinked senders only gets the link message', async () => {
      const { send, memory } = setup(null, key);
      await send({ userId: 'a@lid', isMe: false }, '/reset');
      expect(memory.deleteThread).not.toHaveBeenCalled();
    });

    describe('slash commands (Telegram)', () => {
      it('/reset clears memory without running the agent', async () => {
        const { slash, memory, channelPost, defaultHandler } = setup(
          'user_1',
          key,
        );
        await slash('/reset');
        expect(memory.deleteThread).toHaveBeenCalledWith('t1');
        expect(channelPost).toHaveBeenCalledWith('Listo, empezamos de cero 🧭');
        expect(defaultHandler).not.toHaveBeenCalled();
      });

      it('other commands get help, never the agent', async () => {
        const { slash, memory, channelPost, defaultHandler } = setup(
          'user_1',
          key,
        );
        await slash('/start');
        expect(channelPost.mock.calls[0][0]).toContain('/reset');
        expect(memory.deleteThread).not.toHaveBeenCalled();
        expect(defaultHandler).not.toHaveBeenCalled();
      });

      it('unlinked senders get the link message', async () => {
        const { slash, channelPost, links } = setup(null, key);
        await slash('/start');
        expect(links.issueToken).toHaveBeenCalledWith('tg-1');
        expect(channelPost.mock.calls[0][0]).toContain('vinculá tu cuenta');
      });

      it('ignores commands outside DMs', async () => {
        const { slash, channelPost, links } = setup('user_1', key);
        await slash('/reset', false);
        expect(links.findUserByJid).not.toHaveBeenCalled();
        expect(channelPost).not.toHaveBeenCalled();
      });
    });

    it('marks the open check-in answered for linked senders', async () => {
      const { send, notifications } = setup('user_1', key);
      await send({ userId: 'jid-1', isMe: false });
      expect(notifications.markAnswered).toHaveBeenCalledWith('user_1');
    });

    it('does not mark anything for unlinked senders', async () => {
      const { send, notifications } = setup(null, key);
      await send({ userId: 'jid-1', isMe: false });
      expect(notifications.markAnswered).not.toHaveBeenCalled();
    });

    it('still runs the agent when markAnswered fails', async () => {
      const { send, notifications, defaultHandler } = setup('user_1', key);
      notifications.markAnswered.mockRejectedValue(new Error('db down'));
      await send({ userId: 'jid-1', isMe: false });
      expect(defaultHandler).toHaveBeenCalled();
    });

    it('ignores the bot own messages', async () => {
      const { send, links, thread, defaultHandler } = setup(null, key);
      await send({ userId: 'me@s.whatsapp.net', isMe: true });
      expect(links.findUserByJid).not.toHaveBeenCalled();
      expect(thread.post).not.toHaveBeenCalled();
      expect(defaultHandler).not.toHaveBeenCalled();
    });

    it('scopes memory to the Norte user, falling back to the default', async () => {
      const linked = setup('user_1', key).channel.resolveResourceId!;
      const unlinked = setup(null, key).channel.resolveResourceId!;
      const ctx = (userId: string) =>
        ({
          message: { author: { userId } },
          defaultResourceId: `${key}:${userId}`,
        }) as never;
      await expect(linked(ctx('a@lid'))).resolves.toBe('user:user_1');
      await expect(unlinked(ctx('a@lid'))).resolves.toBe(`${key}:a@lid`);
    });

    it('hides raw errors from users', () => {
      const { channel } = setup(null, key);
      const config = channel.adapters[key] as {
        formatError: (e: Error) => unknown;
      };
      expect(config.formatError(new Error('db exploded'))).toBe(
        'Ups, algo salió mal. Probá de nuevo en un rato.',
      );
    });

    it('never posts tool calls or tool errors to the chat', () => {
      const { channel } = setup(null, key);
      expect(channel.adapters[key]).toMatchObject({ toolDisplay: 'hidden' });
    });

    it('acks the turn with 👀 and clears it after the reply', async () => {
      const { send, adapter, defaultHandler } = setup('user_1', key);
      await send({ userId: 'a@lid', isMe: false });
      expect(adapter.addReaction).toHaveBeenCalledWith('thread-1', 'm1', '👀');
      expect(adapter.removeReaction).toHaveBeenCalledWith(
        'thread-1',
        'm1',
        '👀',
      );
      expect(adapter.addReaction).not.toHaveBeenCalledWith(
        'thread-1',
        'm1',
        '😢',
      );
      expect(adapter.addReaction.mock.invocationCallOrder[0]).toBeLessThan(
        defaultHandler.mock.invocationCallOrder[0],
      );
      expect(defaultHandler.mock.invocationCallOrder[0]).toBeLessThan(
        adapter.removeReaction.mock.invocationCallOrder[0],
      );
    });

    it('marks failed turns with 😢', async () => {
      const { send, adapter, defaultHandler, channel } = setup('user_1', key);
      const config = channel.adapters[key] as {
        formatError: (e: Error) => unknown;
      };
      defaultHandler.mockImplementation(async () => {
        await Promise.resolve();
        config.formatError(new Error('boom'));
      });
      await send({ userId: 'a@lid', isMe: false });
      expect(adapter.removeReaction).toHaveBeenCalledWith(
        'thread-1',
        'm1',
        '👀',
      );
      expect(adapter.addReaction).toHaveBeenLastCalledWith(
        'thread-1',
        'm1',
        '😢',
      );
      // Telegram's removeReaction clears all reactions, so 😢 must come after it.
      expect(adapter.removeReaction.mock.invocationCallOrder[0]).toBeLessThan(
        adapter.addReaction.mock.invocationCallOrder[1],
      );
    });

    it('reacts on every queued message of the batch', async () => {
      const { send, adapter, ctx } = setup('user_1', key);
      ctx.skipped.push(
        ...([
          { id: 's1', attachments: [] },
          { id: 's2', attachments: [] },
        ] as unknown as HandlerArgs[1][]),
      );
      await send({ userId: 'a@lid', isMe: false });
      for (const id of ['s1', 's2', 'm1']) {
        expect(adapter.addReaction).toHaveBeenCalledWith('thread-1', id, '👀');
        expect(adapter.removeReaction).toHaveBeenCalledWith(
          'thread-1',
          id,
          '👀',
        );
      }
    });

    it('does not react for unlinked senders', async () => {
      const { send, adapter } = setup(null, key);
      await send({ userId: 'a@lid', isMe: false });
      expect(adapter.addReaction).not.toHaveBeenCalled();
    });

    it('still runs the agent when reactions fail', async () => {
      const { send, adapter, defaultHandler } = setup('user_1', key);
      adapter.addReaction.mockRejectedValue(new Error('nope'));
      adapter.removeReaction.mockRejectedValue(new Error('nope'));
      await expect(
        send({ userId: 'a@lid', isMe: false }),
      ).resolves.toBeUndefined();
      expect(defaultHandler).toHaveBeenCalledOnce();
    });
  });

  describe('voice notes', () => {
    const voiceNote = () => ({
      type: 'audio',
      mimeType: 'audio/ogg; codecs=opus',
      fetchData: vi.fn().mockResolvedValue(Buffer.from('ogg')),
    });

    it('replaces audio with its transcript before running the agent', async () => {
      const { send, transcribe, defaultHandler } = setup('user_1');
      const image = { type: 'image', mimeType: 'image/jpeg' };
      await send({ userId: 'a@lid', isMe: false }, '', [voiceNote(), image]);
      expect(transcribe).toHaveBeenCalledWith(Buffer.from('ogg'));
      expect(defaultHandler.mock.calls[0][1]).toMatchObject({
        text: 'gasté 5 lucas en el súper',
        formatted: undefined,
        attachments: [image],
      });
    });

    it('marks the check-in answered before transcribing', async () => {
      const { send, transcribe, notifications } = setup('user_1');
      await send({ userId: 'a@lid', isMe: false }, '', [voiceNote()]);
      expect(
        notifications.markAnswered.mock.invocationCallOrder[0],
      ).toBeLessThan(transcribe.mock.invocationCallOrder[0]);
    });

    it('passes a placeholder when the voice note has no speech', async () => {
      const { send, transcribe, defaultHandler } = setup('user_1');
      transcribe.mockResolvedValue('');
      await send({ userId: 'a@lid', isMe: false }, '', [voiceNote()]);
      expect(defaultHandler.mock.calls[0][1]).toMatchObject({
        text: '[Nota de voz sin habla reconocible]',
        attachments: [],
      });
    });

    it('keeps the audio when transcription fails', async () => {
      const { send, transcribe, defaultHandler } = setup('user_1');
      transcribe.mockRejectedValue(new Error('down'));
      const audio = voiceNote();
      await send({ userId: 'a@lid', isMe: false }, '', [audio]);
      expect(defaultHandler.mock.calls[0][1]).toMatchObject({
        text: '',
        attachments: [audio],
      });
    });
  });

  it('ignores messages typed on the paired phone (raw.key.fromMe)', async () => {
    const { createBaileysAdapter } = await import('chat-adapter-baileys');
    const adapter = createBaileysAdapter({
      auth: {
        state: {
          creds: {},
          keys: { get: () => Promise.resolve({}), set: async () => {} },
        } as never,
        saveCreds: async () => {},
      },
    });
    const fromMe = adapter.parseMessage({
      key: { remoteJid: '549111@s.whatsapp.net', fromMe: true, id: 'X1' },
      message: { conversation: 'hola' },
      messageTimestamp: 1,
    });
    const incoming = adapter.parseMessage({
      key: { remoteJid: '549111@s.whatsapp.net', fromMe: false, id: 'X2' },
      message: { conversation: 'hola' },
      messageTimestamp: 1,
    });

    const { dm, links, thread, defaultHandler, ctx } = setup(null, 'whatsapp');
    await dm(thread as unknown as HandlerArgs[0], fromMe, defaultHandler, ctx);
    expect(links.findUserByJid).not.toHaveBeenCalled();
    expect(thread.post).not.toHaveBeenCalled();
    expect(defaultHandler).not.toHaveBeenCalled();

    await dm(
      thread as unknown as HandlerArgs[0],
      incoming,
      defaultHandler,
      ctx,
    );
    expect(links.findUserByJid).toHaveBeenCalledWith('549111@s.whatsapp.net');
  });
});
