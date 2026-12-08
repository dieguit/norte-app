import { verifyToken } from '@clerk/backend';
import {
  ConflictException,
  GoneException,
  type INestApplication,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ZodValidationPipe } from 'nestjs-zod';
import type { PostHog } from 'posthog-node';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { linkDistinctId, setPostHog } from '../analytics/posthog';
import { ClerkAuthGuard } from '../profile/clerk-auth.guard';
import { OnboardingService } from '../onboarding/onboarding.service';
import { WHATSAPP_ADAPTER } from './whatsapp.adapter.provider';
import { WhatsappController } from './whatsapp.controller';
import { WhatsappLinksService } from './whatsapp-links.service';

const capture = vi.fn();
const alias = vi.fn();

const getUser = vi.hoisted(() => vi.fn());
vi.mock('@clerk/backend', () => ({
  verifyToken: vi.fn(),
  createClerkClient: () => ({ users: { getUser } }),
}));

const token = 'a'.repeat(43);
const path = `/whatsapp/links/${token}/claim`;

async function makeApp(
  adapter: unknown,
  claim = vi.fn(),
  onboarding = { route: vi.fn().mockResolvedValue('agent'), start: vi.fn() },
) {
  const module = await Test.createTestingModule({
    controllers: [WhatsappController],
    providers: [
      ClerkAuthGuard,
      { provide: WhatsappLinksService, useValue: { claim } },
      { provide: WHATSAPP_ADAPTER, useValue: adapter },
      { provide: OnboardingService, useValue: onboarding },
      {
        provide: ConfigService,
        useValue: {
          getOrThrow: (key: string) =>
            ({
              CLERK_SECRET_KEY: 'key',
              CLERK_ISSUER_URL: 'https://clerk.example.test',
              CLERK_AUTHORIZED_PARTIES: ['http://localhost:3100'],
            })[key],
        },
      },
    ],
  }).compile();
  const app = module.createNestApplication();
  app.useGlobalPipes(new ZodValidationPipe());
  await app.init();
  return app;
}

describe('WhatsappController', () => {
  let app: INestApplication;
  beforeEach(() => {
    capture.mockReset();
    alias.mockReset();
    setPostHog({ capture, alias } as unknown as PostHog);
    vi.mocked(verifyToken).mockResolvedValue({
      sub: 'user_1',
      iss: 'https://clerk.example.test',
    } as never);
    getUser.mockReset().mockResolvedValue({ firstName: 'Ana' });
  });
  afterEach(async () => app?.close());

  it('requires authentication', async () => {
    app = await makeApp(null);
    await request(app.getHttpServer()).post(path).expect(401);
  });

  it('rejects malformed tokens', async () => {
    app = await makeApp(null);
    await request(app.getHttpServer())
      .post('/whatsapp/links/short/claim')
      .set('Authorization', 'Bearer t')
      .expect(400);
  });

  it('claims for the signed-in user and confirms on WhatsApp (lid JID)', async () => {
    const claim = vi
      .fn()
      .mockResolvedValue({ jid: '123@lid', alreadyClaimed: false });
    const adapter = {
      openDM: vi.fn().mockResolvedValue('whatsapp:thread-123'),
      postMessage: vi.fn().mockResolvedValue({}),
    };
    app = await makeApp({ key: 'whatsapp', adapter }, claim);
    await request(app.getHttpServer())
      .post(path)
      .set('Authorization', 'Bearer t')
      .expect(200, { linked: true });
    expect(claim).toHaveBeenCalledWith(token, 'user_1');
    expect(adapter.openDM).toHaveBeenCalledWith('123@lid');
    expect(getUser).toHaveBeenCalledWith('user_1');
    expect(adapter.postMessage).toHaveBeenCalledWith(
      'whatsapp:thread-123',
      'Hola Ana! Ya asociamos este número a tu usuario de Norte. Te cuento qué podés hacer en este asistente?',
    );
  });

  it('greets without a name when the user has no first name', async () => {
    getUser.mockResolvedValue({ firstName: null });
    const adapter = {
      openDM: vi.fn().mockResolvedValue('whatsapp:thread-123'),
      postMessage: vi.fn().mockResolvedValue({}),
    };
    app = await makeApp(
      { key: 'whatsapp', adapter },
      vi.fn().mockResolvedValue({ jid: '123@lid', alreadyClaimed: false }),
    );
    await request(app.getHttpServer())
      .post(path)
      .set('Authorization', 'Bearer t')
      .expect(200, { linked: true });
    expect(adapter.postMessage).toHaveBeenCalledWith(
      'whatsapp:thread-123',
      'Hola! Ya asociamos este número a tu usuario de Norte. Te cuento qué podés hacer en este asistente?',
    );
  });

  it('starts onboarding instead of sending the greeting', async () => {
    const adapter = {
      openDM: vi.fn().mockResolvedValue('whatsapp:thread-123'),
      postMessage: vi.fn().mockResolvedValue({}),
    };
    const onboarding = {
      route: vi.fn().mockResolvedValue('onboarding'),
      start: vi.fn(
        async (
          _userId: string,
          _opts: unknown,
          post: (text: string) => Promise<unknown>,
        ) => post('Empecemos'),
      ),
    };
    app = await makeApp(
      { key: 'whatsapp', adapter },
      vi.fn().mockResolvedValue({ jid: '123@lid', alreadyClaimed: false }),
      onboarding,
    );
    await request(app.getHttpServer())
      .post(path)
      .set('Authorization', 'Bearer t')
      .expect(200);
    expect(onboarding.start).toHaveBeenCalledWith(
      'user_1',
      { name: 'Ana' },
      expect.any(Function),
    );
    expect(adapter.postMessage.mock.calls).toEqual([
      ['whatsapp:thread-123', 'Empecemos'],
    ]);
  });

  it('does not send confirmation on idempotent re-claim', async () => {
    const claim = vi
      .fn()
      .mockResolvedValue({ jid: '123@lid', alreadyClaimed: true });
    const adapter = {
      openDM: vi.fn(),
      postMessage: vi.fn(),
    };
    app = await makeApp({ key: 'whatsapp', adapter }, claim);
    await request(app.getHttpServer())
      .post(path)
      .set('Authorization', 'Bearer t')
      .expect(200, { linked: true });
    expect(claim).toHaveBeenCalledWith(token, 'user_1');
    expect(adapter.openDM).not.toHaveBeenCalled();
    expect(adapter.postMessage).not.toHaveBeenCalled();
  });

  it('still succeeds when the confirmation cannot be sent', async () => {
    const claim = vi
      .fn()
      .mockResolvedValue({ jid: '123@lid', alreadyClaimed: false });
    const adapter = {
      openDM: vi.fn().mockResolvedValue('whatsapp:thread-123'),
      postMessage: vi.fn().mockRejectedValue(new Error('socket closed')),
    };
    app = await makeApp({ key: 'whatsapp', adapter }, claim);
    await request(app.getHttpServer())
      .post(path)
      .set('Authorization', 'Bearer t')
      .expect(200, { linked: true });
  });

  it('succeeds without an adapter (WhatsApp disabled)', async () => {
    app = await makeApp(
      null,
      vi.fn().mockResolvedValue({ jid: '123@lid', alreadyClaimed: false }),
    );
    await request(app.getHttpServer())
      .post(path)
      .set('Authorization', 'Bearer t')
      .expect(200, { linked: true });
  });

  it('maps service errors to status codes', async () => {
    app = await makeApp(
      null,
      vi.fn().mockRejectedValue(new ConflictException('otro')),
    );
    await request(app.getHttpServer())
      .post(path)
      .set('Authorization', 'Bearer t')
      .expect(409);
  });

  it('aliases the link id and tracks a new link', async () => {
    const claim = vi
      .fn()
      .mockResolvedValue({ jid: '1@lid', alreadyClaimed: false });
    app = await makeApp(
      { key: 'whatsapp', adapter: { openDM: vi.fn(), postMessage: vi.fn() } },
      claim,
    );
    await request(app.getHttpServer())
      .post(path)
      .set('Authorization', 'Bearer t')
      .expect(200);
    expect(alias).toHaveBeenCalledWith({
      distinctId: 'user_1',
      alias: linkDistinctId(token),
    });
    expect(capture).toHaveBeenCalledWith({
      distinctId: 'user_1',
      event: 'bot_account_linked',
      properties: { channel: 'whatsapp' },
    });
  });

  it('does not track already-claimed links', async () => {
    const claim = vi
      .fn()
      .mockResolvedValue({ jid: '1@lid', alreadyClaimed: true });
    app = await makeApp(null, claim);
    await request(app.getHttpServer())
      .post(path)
      .set('Authorization', 'Bearer t')
      .expect(200);
    expect(alias).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });

  it.each([
    [new NotFoundException('Link inválido'), 404, 'not_found'],
    [new GoneException('Link vencido'), 410, 'expired'],
    [new ConflictException('x'), 409, 'conflict'],
  ])('tracks failed claims (%s)', async (error, status, reason) => {
    app = await makeApp(
      { key: 'telegram', adapter: {} },
      vi.fn().mockRejectedValue(error),
    );
    await request(app.getHttpServer())
      .post(path)
      .set('Authorization', 'Bearer t')
      .expect(status);
    expect(capture).toHaveBeenCalledWith({
      distinctId: 'user_1',
      event: 'bot_link_failed',
      properties: { channel: 'telegram', reason },
    });
  });
});
