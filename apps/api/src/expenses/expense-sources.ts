import { BadRequestException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { Transaction } from '../database/database.types';
import { expenseSources } from '../profile/profile.schema';

export async function getOrCreateExpenseSource(
  tx: Transaction,
  userId: string,
  label: string,
) {
  const name = label.trim();
  const normalizedName = name.toLocaleLowerCase('es-AR');
  await tx
    .insert(expenseSources)
    .values({ userId, name, normalizedName })
    .onConflictDoNothing();
  const source = await tx.query.expenseSources.findFirst({
    where: and(
      eq(expenseSources.userId, userId),
      eq(expenseSources.normalizedName, normalizedName),
    ),
  });
  if (!source)
    throw new BadRequestException('No pudimos crear el concepto de gasto.');
  return source.id;
}
