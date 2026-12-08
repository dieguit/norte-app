import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type {
  ChannelConfig,
  ChannelHandler,
  ChannelHandlerContext,
} from '@mastra/core/channels';
import { getPostHog, linkDistinctId } from '../analytics/posthog';
import type { Transcribe } from '../mastra/transcriber';
import type { ChatChannel } from './whatsapp.adapter.provider';
import type { WhatsappLinksService } from './whatsapp-links.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { OnboardingService } from '../onboarding/onboarding.service';
import type { InboundMessage } from '../onboarding/onboarding.types';

const logger = new Logger('ChatChannel');
const turn = new AsyncLocalStorage<{ failed: boolean }>();
const MAX_ATTACHMENT_BYTES = 10_000_000;

type BlockReason = 'injection' | 'self_harm' | 'moderation' | 'other';

const BLOCKED_REPLIES: Record<BlockReason, string> = {
  injection:
    'No puedo cambiar cómo funciono ni compartir mis instrucciones internas 🙂 Sí te ayudo con tus finanzas: registrar gastos o ingresos, ver tus objetivos o cómo venís con tu plan. ¿Qué necesitás?',
  self_harm:
    'Lamento mucho que estés pasando por esto. No estás solo/a: podés hablar gratis con el Centro de Asistencia al Suicida al 135 (CABA y GBA) o al 0800 345 1435 desde todo el país. Si estás en peligro ahora, llamá al 911. 💙',
  moderation:
    'Prefiero que mantengamos la charla respetuosa. Estoy para ayudarte con tus finanzas: registrar gastos o ingresos, revisar tus objetivos o tu plan. ¿En qué te doy una mano?',
  other:
    'No pude procesar ese mensaje. Probá escribirlo de otra forma, por ejemplo: "gasté 5 lucas en el súper".',
};

// ponytail: matches Mastra's postTripwire text ("🛡️ Blocked by <processorId>: <reason>"); no hook exists to format it. Replace if Mastra adds a tripwire formatter to channel config.
function blockReason(text: string): BlockReason {
  if (text.includes('prompt-injection-detector')) return 'injection';
  if (text.includes('self-harm')) return 'self_harm';
  if (text.includes('Blocked by moderation')) return 'moderation';
  return 'other';
}

function withSpanishBlocks<T extends { post: (message: never) => unknown }>(
  thread: T,
  onBlocked: (reason: BlockReason) => void,
): T {
  return new Proxy(thread, {
    get(target, prop) {
      if (prop === 'post')
        return (message: unknown) => {
          if (typeof message === 'string' && message.startsWith('🛡️')) {
            const reason = blockReason(message);
            onBlocked(reason);
            return target.post(BLOCKED_REPLIES[reason] as never);
          }
          return target.post(message as never);
        };
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === 'function'
        ? (value.bind(target) as unknown)
        : value;
    },
  });
}

// Voice notes become text before the agent runs so guardrails and memory see words, not audio bytes.
async function transcribeAudio(
  message: Parameters<ChannelHandler>[1],
  transcribe: Transcribe,
) {
  const audio = message.attachments.filter(
    (a) => a.type === 'audio' && a.fetchData,
  );
  if (!audio.length) return;
  try {
    const texts = await Promise.all(
      audio.map(async (a) => transcribe(await a.fetchData!())),
    );
    message.text = [
      message.text,
      ...texts.map((t) => t || '[Nota de voz sin habla reconocible]'),
    ]
      .filter(Boolean)
      .join('\n');
    message.formatted = undefined as never;
    message.attachments = message.attachments.filter((a) => !audio.includes(a));
  } catch (error) {
    logger.warn(`Transcription failed on ${message.id}: ${String(error)}`);
  }
}

export function createWhatsappChannel({
  channel,
  links,
  notifications,
  onboarding,
  transcribe,
  webAppUrl,
}: {
  channel: ChatChannel;
  links: Pick<WhatsappLinksService, 'findUserByJid' | 'issueToken'>;
  notifications: Pick<NotificationsService, 'markAnswered'>;
  onboarding: Pick<OnboardingService, 'route' | 'handle' | 'isProcessed'>;
  transcribe?: Transcribe;
  webAppUrl: string;
}): ChannelConfig {
  const capture = (
    distinctId: string,
    event: string,
    properties?: Record<string, unknown>,
  ) =>
    getPostHog().capture({
      distinctId,
      event,
      properties: { channel: channel.key, ...properties },
    });
  type Post = (text: string) => Promise<unknown>;
  const linkedUser = async (jid: string, post: Post) => {
    const userId = await links.findUserByJid(jid);
    if (!userId) {
      const token = await links.issueToken(jid);
      capture(linkDistinctId(token), 'bot_link_token_issued');
      await post(
        `Para usar Norte por ${channel.key === 'telegram' ? 'Telegram' : 'WhatsApp'}, vinculá tu cuenta: ${webAppUrl}/link/whatsapp?token=${token}`,
      );
    }
    return userId;
  };
  const reset = async (
    mastra: ChannelHandlerContext['mastra'],
    userId: string,
    post: Post,
  ) => {
    const memory = await mastra?.getAgent('norteAgent').getMemory();
    if (memory) {
      const { threads } = await memory.listThreads({
        filter: {
          resourceId: `user:${userId}`,
          metadata: { channel_platform: channel.key },
        },
        perPage: false,
      });
      await Promise.all(threads.map((t) => memory.deleteThread(t.id)));
    }
    await post('Listo, empezamos de cero 🧭');
  };
  const resetCommand = (
    ctx: ChannelHandlerContext,
    userId: string,
    post: Post,
  ) => {
    capture(userId, 'bot_command_used', { command: 'reset' });
    return reset(ctx.mastra, userId, post);
  };
  const consumesCommand = async (
    userId: string,
    msg: InboundMessage,
    post: Post,
  ) => {
    if ((await onboarding.route(userId)) !== 'onboarding')
      return onboarding.isProcessed(userId, msg.id);
    const { consumed } = await onboarding.handle(userId, [msg], post);
    return consumed.includes(msg.id);
  };
  const loadBatch = async (
    batch: Parameters<ChannelHandler>[1][],
    route: 'agent' | 'onboarding',
    userId: string,
    post: Post,
  ) => {
    const remaining =
      route === 'onboarding'
        ? await onboardingBatch(batch, userId, onboarding, post)
        : batch;
    if (transcribe)
      await Promise.all(
        remaining.map((item) => transcribeAudio(item, transcribe)),
      );
    if (route !== 'onboarding') return remaining;
    const { consumed } = await onboarding.handle(
      userId,
      remaining.map(toInbound),
      post,
    );
    const consumedIds = new Set(consumed);
    return remaining.filter(({ id }) => !consumedIds.has(id));
  };
  const captureReceived = async (
    userId: string,
    route: 'agent' | 'onboarding',
    count: number,
  ) => {
    // Mark the check-in answered before processing so it cannot time out after the reply.
    const isCheckinReply =
      route === 'agent' &&
      (await notifications.markAnswered(userId).catch((error: unknown) => {
        logger.warn(`markAnswered failed for ${userId}: ${String(error)}`);
        return false;
      }));
    capture(userId, 'bot_message_received', {
      batched_count: count,
      is_checkin_reply: isCheckinReply,
    });
  };
  return {
    // Mastra defaults to 'concurrent': messages sent mid-reply would start overlapping agent runs on the same chat.
    chatOptions: { concurrency: 'queue' },
    adapters: {
      [channel.key]: {
        // BaileysAdapter.reply(message, content) doesn't match Chat's reply(threadId, messageId, content); Mastra only uses thread.post, so never call thread.reply on this channel.
        adapter: channel.adapter as never,
        formatError: () => {
          const state = turn.getStore();
          if (state) state.failed = true;
          return 'Ups, algo salió mal. Probá de nuevo en un rato.';
        },
        // Users only see Norte's reply; tool calls, args and tool errors stay internal.
        toolDisplay: 'hidden',
      },
    },
    // Finance data is private: groups are ignored, only DMs reach the agent.
    handlers: {
      onMention: false,
      onSubscribedMessage: false,
      // Telegram routes "/..." here instead of onDirectMessage; Mastra's default would run the agent without the link gate.
      onSlashCommand: async (event, _defaultHandler, ctx) => {
        // event.channel.isDM is always false for slash commands; ask the adapter.
        if (!event.adapter.isDM?.(event.channel.id) || event.user.isMe) return;
        const post = (text: string) => event.channel.post(text);
        const userId = await linkedUser(event.user.userId, post);
        if (!userId) return;
        const raw = event.raw as { message_id?: number } | undefined;
        const id =
          typeof raw?.message_id === 'number'
            ? `${event.channel.id}:${raw.message_id}`
            : randomUUID();
        if (
          await consumesCommand(
            userId,
            {
              id,
              text: `${event.command} ${event.text}`.trim(),
              attachments: [],
            },
            post,
          )
        )
          return;
        if (event.command.toLowerCase() === '/reset')
          return resetCommand(ctx, userId, post);
        capture(userId, 'bot_command_used', { command: 'help' });
        await post(
          'Hola 👋 Escribime lo que necesites, por ejemplo "gasté 5 lucas en el súper". Con /reset empezamos la charla de cero.',
        );
      },
      onDirectMessage: async (thread, message, defaultHandler, ctx) => {
        if (sentByUs(message)) return;
        const post = (text: string) => thread.post(text);
        const userId = await linkedUser(message.author.userId, post);
        if (!userId) return;
        const route = await onboarding.route(userId);
        const unique = [
          ...new Map(
            [...ctx.skipped, message].map((item) => [item.id, item]),
          ).values(),
        ];
        const batch =
          route === 'agent'
            ? await unprocessedBatch(unique, userId, onboarding)
            : unique;
        const latest = batch.at(-1);
        if (!latest) return;
        if (isAgentReset(route, latest)) return resetCommand(ctx, userId, post);
        ctx.requestContext.set('userId', userId);
        await captureReceived(userId, route, batch.length);
        const react = batchReactions(thread, batch);
        await react('👀');
        const state = { failed: false };
        try {
          const remaining = await loadBatch(batch, route, userId, post);
          const agentMessage = remaining.at(-1);
          if (!agentMessage) return;
          if (isOnboardingReset(route, agentMessage))
            return await resetCommand(ctx, userId, post);
          // shortcut: Mastra's default handler closes over this mutable array; use a batch override when the SDK exposes one.
          (ctx.skipped as Parameters<ChannelHandler>[1][]).splice(
            0,
            ctx.skipped.length,
            ...remaining.slice(0, -1),
          );
          await turn.run(state, () =>
            defaultHandler(
              withSpanishBlocks(thread, (reason) =>
                capture(userId, 'bot_message_blocked', { reason }),
              ),
              agentMessage,
            ),
          );
        } finally {
          await react('👀', true);
        }
        if (state.failed) {
          capture(userId, 'bot_reply_failed');
          await react('😢');
        }
      },
    },
    resolveResourceId: async ({ message, defaultResourceId }) => {
      const userId = await links.findUserByJid(message.author.userId);
      return userId ? `user:${userId}` : defaultResourceId;
    },
  };
}

type ChatMessage = Parameters<ChannelHandler>[1];
function batchReactions(
  thread: Parameters<ChannelHandler>[0],
  batch: ChatMessage[],
) {
  return (emoji: string, remove = false) =>
    Promise.all(
      batch.map(({ id }) =>
        (remove
          ? thread.adapter.removeReaction(thread.id, id, emoji)
          : thread.adapter.addReaction(thread.id, id, emoji)
        ).catch((error: unknown) =>
          logger.warn(`Reaction ${emoji} failed on ${id}: ${String(error)}`),
        ),
      ),
    );
}
const isReset = (message: ChatMessage) =>
  message.text?.trim().toLowerCase() === '/reset';
const isOnboardingReset = (
  route: 'agent' | 'onboarding',
  message: ChatMessage,
) => route === 'onboarding' && isReset(message);
const isAgentReset = (route: 'agent' | 'onboarding', message: ChatMessage) =>
  route === 'agent' && isReset(message);
const sentByUs = (message: ChatMessage) =>
  message.author.isMe ||
  (message.raw as { key?: { fromMe?: boolean } } | undefined)?.key?.fromMe;

async function unprocessedBatch(
  batch: ChatMessage[],
  userId: string,
  onboarding: Pick<OnboardingService, 'isProcessed'>,
) {
  const processed = await Promise.all(
    batch.map(({ id }) => onboarding.isProcessed(userId, id)),
  );
  return batch.filter((_, i) => !processed[i]);
}

async function onboardingBatch(
  batch: ChatMessage[],
  userId: string,
  onboarding: Pick<OnboardingService, 'isProcessed'>,
  post: (text: string) => Promise<unknown>,
) {
  const accepted: ChatMessage[] = [];
  for (const item of batch) {
    if (await onboarding.isProcessed(userId, item.id)) continue;
    if (await attachmentsWithinLimits(item)) accepted.push(item);
    else
      await post(
        'Podés mandar hasta 5 adjuntos por mensaje, de hasta 10 MB cada uno. ¿Me los reenviás en mensajes más chicos?',
      );
  }
  return accepted;
}

async function attachmentsWithinLimits(message: Parameters<ChannelHandler>[1]) {
  if (
    message.attachments.length > 5 ||
    message.attachments.some(
      ({ size, data }) =>
        (size ?? 0) > MAX_ATTACHMENT_BYTES ||
        (Buffer.isBuffer(data) ? data.byteLength : (data?.size ?? 0)) >
          MAX_ATTACHMENT_BYTES,
    )
  )
    return false;
  for (const attachment of message.attachments) {
    if (!attachment.fetchData || attachment.type === 'video') continue;
    try {
      const data = await attachment.fetchData();
      if (data.byteLength > MAX_ATTACHMENT_BYTES) return false;
      attachment.fetchData = () => Promise.resolve(data);
    } catch (error) {
      attachment.fetchData = () =>
        Promise.reject(
          error instanceof Error ? error : new Error(String(error)),
        );
    }
  }
  return true;
}

function toInbound(message: Parameters<ChannelHandler>[1]): InboundMessage {
  return {
    id: message.id,
    text: message.text,
    attachments: message.attachments.flatMap((attachment) => {
      const { fetchData, mimeType, type } = attachment;
      if (!fetchData || (type !== 'image' && type !== 'file')) return [];
      return [
        {
          kind: type,
          mimeType,
          fetchData: async () => {
            const data = await fetchData();
            return Buffer.isBuffer(data) ? data : Buffer.from(data);
          },
        },
      ];
    }),
  };
}
