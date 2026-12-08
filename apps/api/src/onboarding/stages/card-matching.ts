import type {
  DraftCategory,
  DraftCategoryDetail,
  DraftCardCommitment,
} from '../onboarding.types';
import { normalizeOption } from '../options';

export function statementCandidates(
  commitment: DraftCardCommitment,
  categories: DraftCategory[],
  details: DraftCategoryDetail[],
) {
  return details.flatMap((detail) => {
    const category = categories.find((item) => item.key === detail.categoryKey);
    if (
      !category ||
      detail.paymentMethod !== 'card' ||
      detail.cardKey !== commitment.cardKey
    )
      return [];
    const amountMatch =
      detail.currency === commitment.currency &&
      detail.occurrenceAmount !== undefined &&
      Math.abs(Number(detail.occurrenceAmount) - Number(commitment.amount)) <=
        Math.abs(Number(detail.occurrenceAmount)) * 0.1;
    const nameMatch =
      normalizeOption(category.name) ===
      normalizeOption(commitment.description);
    return amountMatch || nameMatch ? [category] : [];
  });
}
