import { onboardingDrafts } from './legacy.schema';
import * as onboarding from '../onboarding/onboarding.schema';
import {
  allocationPlanEntries,
  allocationPlanSnapshots,
  expenses,
  expenseSources,
  financialGoals,
  financialProfiles,
  goalInvestmentPositions,
  goalSavingsPositions,
  goalCompletionWithdrawals,
  incomes,
  incomeSources,
  investmentContributions,
  investmentContributionAllocations,
  savingContributions,
  savingContributionAllocations,
  savingsPlaceTransfers,
  savingsPlaces,
} from '../profile/profile.schema';
import {
  whatsappAuthState,
  whatsappLinks,
  whatsappLinkTokens,
} from '../whatsapp/whatsapp.schema';
import {
  notificationSettings,
  notifications,
} from '../notifications/notifications.schema';

export const schema = {
  ...onboarding,
  onboardingDrafts,
  financialProfiles,
  incomes,
  incomeSources,
  expenses,
  expenseSources,
  allocationPlanSnapshots,
  allocationPlanEntries,
  financialGoals,
  goalSavingsPositions,
  goalInvestmentPositions,
  savingContributions,
  savingContributionAllocations,
  savingsPlaces,
  savingsPlaceTransfers,
  goalCompletionWithdrawals,
  investmentContributions,
  investmentContributionAllocations,
  whatsappAuthState,
  whatsappLinks,
  whatsappLinkTokens,
  notificationSettings,
  notifications,
};

export type Schema = typeof schema;
export * from '../onboarding/onboarding.schema';
// Playwright's CJS interop can't see star re-exports; e2e seed imports this by name.
export { onboardingBaselines } from '../onboarding/onboarding.schema';
export {
  allocationPlanEntries,
  allocationPlanSnapshots,
  expenses,
  expenseSources,
  financialGoals,
  financialProfiles,
  goalInvestmentPositions,
  goalSavingsPositions,
  goalCompletionWithdrawals,
  incomes,
  incomeSources,
  investmentContributions,
  investmentContributionAllocations,
  savingContributions,
  savingContributionAllocations,
  savingsPlaceTransfers,
  savingsPlaces,
  onboardingDrafts,
  whatsappAuthState,
  whatsappLinks,
  whatsappLinkTokens,
  notificationSettings,
  notifications,
};
