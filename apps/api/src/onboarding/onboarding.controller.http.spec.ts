import { type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ZodValidationPipe } from 'nestjs-zod';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPostHog } from '../analytics/posthog';
import { OnboardingController } from './onboarding.controller';
import { OnboardingRepository } from './onboarding.repository';
import { OnboardingService } from './onboarding.service';

vi.mock('./extractor', () => ({ createOnboardingExtractor: vi.fn() }));

const known = '00000000-0000-4000-8000-000000000001';
const missing = '00000000-0000-4000-8000-000000000002';
const url = 'https://example.test/playlist';

describe('GET /r/playlist/:token', () => {
  let app: INestApplication;
  afterEach(async () => {
    await app?.close();
    vi.restoreAllMocks();
  });

  async function init(playlist?: string) {
    const lookup = vi.fn((token: string) =>
      Promise.resolve(token === known ? 'user_1' : null),
    );
    const module = await Test.createTestingModule({
      controllers: [OnboardingController],
      providers: [
        OnboardingService,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              key === 'PLAYLIST_URL' ? playlist : undefined,
          },
        },
        {
          provide: OnboardingRepository,
          useValue: {
            findUserIdByPlaylistToken: lookup,
            getSession: vi.fn().mockResolvedValue({ stage: 0 }),
          },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ZodValidationPipe());
    await app.init();
    return lookup;
  }

  it('redirects publicly and records the click without the token', async () => {
    await init(url);
    const capture = vi.spyOn(getPostHog(), 'capture');
    await request(app.getHttpServer())
      .get(`/r/playlist/${known}`)
      .expect(302)
      .expect('Location', url);
    expect(capture).toHaveBeenCalledWith({
      distinctId: 'user_1',
      event: 'playlist_click',
      properties: { channel: undefined, stage: 0 },
    });
  });

  it('returns 404 for unknown tokens', async () => {
    await init(url);
    await request(app.getHttpServer())
      .get(`/r/playlist/${missing}`)
      .expect(404);
  });

  it('returns 404 when the playlist is unset', async () => {
    const lookup = await init();
    await request(app.getHttpServer()).get(`/r/playlist/${known}`).expect(404);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('validates the token format before lookup', async () => {
    const lookup = await init(url);
    await request(app.getHttpServer()).get('/r/playlist/invalid').expect(400);
    expect(lookup).not.toHaveBeenCalled();
  });
});
