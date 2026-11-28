import { effectiveScenario, eventHappensIn } from './engine';
import type { Month } from './month';
import type { FinplanData, MonthItem } from './schema';

/**
 * The lines the plan gives a category in a month: one per event that lands there,
 * and one named `restName` for whatever else makes up its budget.
 */
export function plannedItems(data: FinplanData, scenarioId: string, month: Month, categoryId: string, budget: number, restName: string): MonthItem[] {
  const items: MonthItem[] = effectiveScenario(data, scenarioId).events
    .filter((event) => event.categoryId === categoryId && !event.basedOnCategoryId && event.amount !== 0 && eventHappensIn(event, month))
    .map((event) => ({ name: event.name, amount: event.amount }));
  const rest = budget - items.reduce((total, item) => total + item.amount, 0);
  if (Math.abs(rest) >= 0.005) items.push({ name: restName, amount: rest });
  return items;
}

/** Names already used for lines of a category, in past months and in planned events, most used first. */
export function itemNames(data: FinplanData, categoryId: string): string[] {
  const uses = new Map<string, number>();
  const count = (name: string) => uses.set(name, (uses.get(name) ?? 0) + 1);
  for (const record of data.months) for (const item of record.items?.[categoryId] ?? []) count(item.name);
  for (const scenario of data.scenarios) for (const event of scenario.events) if (event.categoryId === categoryId) count(event.name);
  return [...uses.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt')).map(([name]) => name);
}

/** Categories that only get money from events: outside those months their line can stay hidden. */
export function eventOnlyCategories(data: FinplanData, scenarioId: string): Set<string> {
  const { rules, events } = effectiveScenario(data, scenarioId);
  const withRule = new Set(rules.filter((rule) => rule.monthlyAmount !== undefined).map((rule) => rule.categoryId));
  return new Set(events.map((event) => event.categoryId).filter((id) => !withRule.has(id)));
}
