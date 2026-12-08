import type { Money } from './onboarding.types';

type Quote = { compra?: number; venta?: number; casa?: string };
const URL = 'https://dolarapi.com/v1/dolares/bolsa';

function quoteValue(quote: Quote) {
  const value = quote.venta ?? quote.compra;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
    throw new Error('Invalid DolarApi quote');
  return value.toFixed(2);
}

export class FxService {
  private cachedDay?: string;
  private cachedQuote?: Money;
  private lastKnown?: Money;

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async usdArs(): Promise<Money | null> {
    const today = new Date().toISOString().slice(0, 10);
    if (this.cachedDay === today && this.cachedQuote) return this.cachedQuote;
    try {
      const response = await this.fetchImpl(URL);
      if (!response.ok) throw new Error(`DolarApi HTTP ${response.status}`);
      const value = quoteValue((await response.json()) as Quote);
      this.cachedDay = today;
      this.cachedQuote = value;
      this.lastKnown = this.cachedQuote;
      return this.cachedQuote;
    } catch {
      return this.lastKnown ?? null;
    }
  }
}
