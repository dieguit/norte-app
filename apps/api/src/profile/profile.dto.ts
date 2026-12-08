import { createZodDto } from 'nestjs-zod';
import { ProfileResponseSchema } from '@repo/shared-types';

export const ProfileResponseDto = createZodDto(ProfileResponseSchema);
