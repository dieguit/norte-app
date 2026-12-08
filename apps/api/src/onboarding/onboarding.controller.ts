import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Redirect,
} from '@nestjs/common';
import { createZodDto, ZodValidationPipe } from 'nestjs-zod';
import { z } from 'zod';
import { OnboardingService } from './onboarding.service';

class PlaylistParams extends createZodDto(z.object({ token: z.uuid() })) {}

@Controller('r')
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get('playlist/:token')
  @Redirect()
  async playlist(
    @Param(new ZodValidationPipe(PlaylistParams)) { token }: PlaylistParams,
  ) {
    const url = await this.onboarding.playlistTarget(token);
    if (!url) throw new NotFoundException();
    return { url, statusCode: 302 };
  }
}
