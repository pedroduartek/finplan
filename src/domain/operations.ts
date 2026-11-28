import { lastClosedMonth, nextMonthToClose, project } from './engine';
import type { Month } from './month';
import type { FinplanData, MonthItem, MonthRecord } from './schema';

/** Changes return a new data object; the input is never modified. */
const copy = (data: FinplanData): FinplanData => structuredClone(data);

const sortMonths = (data: FinplanData): void => {
  data.months.sort((a, b) => (a.month < b.month ? -1 : 1));
};

const withoutZeros = (amounts: Record<string, number>): Record<string, number> =>
  Object.fromEntries(Object.entries(amounts).filter(([, amount]) => amount !== 0));

export type MonthItems = Record<string, MonthItem[]>;

/** Keeps the lines of categories that have any; undefined when none is left. */
const givenItems = (items: MonthItems | undefined): MonthItems | undefined => {
  const kept = Object.entries(items ?? {}).filter(([, lines]) => lines.length > 0);
  return kept.length > 0 ? Object.fromEntries(kept.map(([id, lines]) => [id, lines.map((line) => ({ ...line }))])) : undefined;
};

export interface MonthValues {
  amounts: Record<string, number>;
  balances: Record<string, number>;
  /** Named lines of a category; they must add up to its amount. */
  items?: MonthItems;
  note?: string;
}

/** Records what really happened in a month. Only the month after the last closed one can be closed. */
export function closeMonth(data: FinplanData, month: Month, values: MonthValues): FinplanData {
  const expected = nextMonthToClose(data);
  if (expected !== undefined && month !== expected) {
    throw new Error(`The next month to close is ${expected}`);
  }
  const next = copy(data);
  // The plan of the base scenario as it stands now: later changes to the rules will not rewrite it.
  const budget = project(data, data.scenarios[0]!.id).find((r) => r.month === month)?.budget;
  const items = givenItems(values.items);
  const record: MonthRecord = {
    month,
    closed: true,
    amounts: withoutZeros(values.amounts),
    ...(items ? { items } : {}),
    balances: { ...values.balances },
    ...(budget ? { planned: withoutZeros(budget) } : {}),
    ...(values.note ? { note: values.note } : {}),
  };
  // With no closed month yet, the history starts here: earlier forecasts would break the sequence.
  next.months = next.months.filter((m) => m.month !== month && (expected !== undefined || m.month > month));
  next.months.push(record);
  sortMonths(next);
  return next;
}

/** Corrects a month that is already closed. */
export function updateClosedMonth(data: FinplanData, month: Month, values: MonthValues): FinplanData {
  const next = copy(data);
  const record = next.months.find((m) => m.month === month && m.closed);
  if (!record) throw new Error(`${month} is not a closed month`);
  record.amounts = withoutZeros(values.amounts);
  record.balances = { ...values.balances };
  const items = givenItems(values.items);
  if (items) record.items = items;
  else delete record.items;
  if (values.note) record.note = values.note;
  else delete record.note;
  return next;
}

/** Turns the last closed month back into a forecast, keeping its amounts. */
export function reopenLastMonth(data: FinplanData): FinplanData {
  const last = lastClosedMonth(data);
  if (!last) throw new Error('There is no closed month');
  const next = copy(data);
  const record = next.months.find((m) => m.month === last)!;
  record.closed = false;
  delete record.balances;
  delete record.planned;
  delete record.debts;
  return next;
}

/** Sets manual amounts for a future month; they replace the rules for the categories given. */
export function setForecast(data: FinplanData, month: Month, amounts: Record<string, number>, note?: string, items?: MonthItems): FinplanData {
  const last = lastClosedMonth(data);
  if (last !== undefined && month <= last) throw new Error(`${month} is already closed`);
  const next = copy(data);
  next.months = next.months.filter((m) => m.month !== month);
  if (Object.keys(amounts).length > 0 || note) {
    const lines = givenItems(items);
    next.months.push({ month, closed: false, amounts: { ...amounts }, ...(lines ? { items: lines } : {}), ...(note ? { note } : {}) });
    sortMonths(next);
  }
  return next;
}

/** A short unique id, readable enough to recognise in the data file. */
export function newId(prefix: string): string {
  return `${prefix}-${globalThis.crypto.randomUUID().slice(0, 8)}`;
}
