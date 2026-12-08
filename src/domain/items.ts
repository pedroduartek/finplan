import { effectiveScenario, eventHappensIn } from './engine';
import type { Month } from './month';
import { setForecast } from './operations';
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

/** The lines a category holds in an open month: the stored ones, its stored amount as one line, or the plan's. */
export function monthLines(data: FinplanData, scenarioId: string, month: Month, categoryId: string, budget: number, restName: string): MonthItem[] {
  const record = data.months.find((m) => m.month === month);
  const stored = record?.amounts[categoryId];
  return record?.items?.[categoryId]
    ?? (stored === 0 ? [] : stored !== undefined ? [{ name: restName, amount: stored }] : plannedItems(data, scenarioId, month, categoryId, budget, restName));
}

const cents = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

/**
 * Adds a spending line to a category of an open month. The lines start from what the month
 * holds (or the plan), the new amount comes out of the last `restName` line (then earlier ones, never below 0),
 * and the rest of the month stays as it was.
 */
export function addItem(data: FinplanData, scenarioId: string, month: Month, categoryId: string, item: MonthItem, restName: string, budget: number): FinplanData {
  const record = data.months.find((m) => m.month === month);
  const start = monthLines(data, scenarioId, month, categoryId, budget, restName).map((line) => ({ ...line }));
  let toTake = item.amount;
  for (let i = start.length - 1; i >= 0 && toTake > 0; i--) {
    const line = start[i]!;
    if (line.name !== restName || line.amount <= 0) continue;
    const taken = Math.min(line.amount, toTake);
    line.amount = cents(line.amount - taken);
    toTake = cents(toTake - taken);
  }
  const lines = start.filter((line) => line.name !== restName || line.amount !== 0);
  lines.push({ ...item });
  const total = cents(lines.reduce((sum, line) => sum + line.amount, 0));
  const amounts = { ...record?.amounts, [categoryId]: total };
  return setForecast(data, month, amounts, record?.note, { ...record?.items, [categoryId]: lines });
}
