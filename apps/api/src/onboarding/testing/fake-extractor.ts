import type { Extracted, OnboardingExtractor } from '../extractor';

export class FakeExtractor implements OnboardingExtractor {
  next: Extracted = { offTopic: false };
  readonly scripts = new Map<string, Extracted[]>();
  choice?: number;
  enqueue(method: string, ...results: Extracted[]) {
    this.scripts.set(method, [...(this.scripts.get(method) ?? []), ...results]);
  }
  take(method: string) {
    return this.scripts.get(method)?.shift() ?? this.next;
  }
  parseName() {
    return Promise.resolve(this.take('parseName'));
  }
  parseIncome() {
    return Promise.resolve(this.take('parseIncome'));
  }
  parseCategorySelection() {
    return Promise.resolve(this.take('parseCategorySelection'));
  }
  parseCategoryDetail() {
    return Promise.resolve(this.take('parseCategoryDetail'));
  }
  parseMaxChoice() {
    return Promise.resolve(this.take('parseMaxChoice'));
  }
  parseLoan() {
    return Promise.resolve(this.take('parseLoan'));
  }
  parseLoanPlan() {
    return Promise.resolve(this.take('parseLoanPlan'));
  }
  parseCardStatement() {
    return Promise.resolve(this.take('parseCardStatement'));
  }
  parsePostClose() {
    return Promise.resolve(this.take('parsePostClose'));
  }
  parseMissingItem() {
    return Promise.resolve(this.take('parseMissingItem'));
  }
  applyCorrection() {
    return Promise.resolve(this.take('applyCorrection'));
  }
  classifyChoice() {
    return Promise.resolve(this.choice ?? null);
  }
}
