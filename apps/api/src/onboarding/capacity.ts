import BigNumber from 'bignumber.js';
import type {
  CapacityTotals,
  Draft,
  DraftCategoryDetail,
  Money,
} from './onboarding.types';

const months = { monthly: 1, bimonthly: 2, quarterly: 3, annual: 12 } as const;
const zero = () => new BigNumber(0);
const fmt = (n: BigNumber) => n.decimalPlaces(2).toFixed(2);
const ars = (amount: Money, currency: 'ARS' | 'USD', fx?: Money) =>
  new BigNumber(amount).times(currency === 'USD' ? (fx ?? 0) : 1);

function monthlyAmount(detail: DraftCategoryDetail): Money | undefined {
  if (detail.occurrenceAmount === undefined) return undefined;
  return fmt(
    new BigNumber(detail.occurrenceAmount).dividedBy(months[detail.frequency]),
  );
}

export function calculateCapacity(
  draft: Draft,
  fxUsdArs?: Money,
): CapacityTotals {
  let income = zero();
  for (const row of draft.incomes) {
    if (row.frequency === 'monthly')
      income = income.plus(ars(row.amount, row.currency, fxUsdArs));
  }
  let essential = zero(),
    reducibleMax = zero(),
    treatMax = zero();
  const pendingCategoryKeys: string[] = [];
  for (const category of draft.categories) {
    const detail = draft.details.find(
      (item) => item.categoryKey === category.key,
    );
    if (!detail?.occurrenceAmount) {
      pendingCategoryKeys.push(category.key);
      continue;
    }
    const monthly = monthlyAmount(detail)!;
    const plan =
      category.level === 'essential' ? monthly : (detail.maxAmount ?? monthly);
    const amount = ars(plan, detail.currency, fxUsdArs);
    if (category.level === 'essential') essential = essential.plus(amount);
    else if (category.level === 'reducible')
      reducibleMax = reducibleMax.plus(amount);
    else treatMax = treatMax.plus(amount);
  }
  return {
    income: fmt(income),
    essential: fmt(essential),
    reducibleMax: fmt(reducibleMax),
    treatMax: fmt(treatMax),
    capacity: fmt(income.minus(essential).minus(reducibleMax).minus(treatMax)),
    pendingCategoryKeys,
  };
}
