import { effectiveScenario, lastClosedMonth, nextMonthToClose, project, type MonthResult } from './engine';
import { addMonths, monthIndex, yearOf, type Month } from './month';
import type { AssetGrowth, Category, FinplanData, Goal, PlannedEvent, Rule } from './schema';

/** Everything here is derived from the data and the projection; nothing is stored. */

const scaled = (values: Record<string, number>, factor: number): Record<string, number> =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value * factor]));

/** What one unit of money of a future month is worth in money of the reference month. */
export function realFactor(month: Month, reference: Month, inflation: number, byYear: Record<string, number> = {}): number {
  const start = monthIndex(reference);
  const months = monthIndex(month) - start;
  if (months <= 0) return 1;
  // Each month loses a twelfth of the inflation of its own year.
  let exponent = 0;
  for (let step = 1; step <= months; step++) {
    exponent += Math.log1p(byYear[String(Math.floor((start + step) / 12))] ?? inflation);
  }
  return Math.exp(-exponent / 12);
}

/** The same projection in money of the reference month. Months up to the reference are left as they are. */
export function inRealTerms(results: MonthResult[], reference: Month, inflation: number, byYear: Record<string, number> = {}): MonthResult[] {
  return results.map((result) => {
    const factor = realFactor(result.month, reference, inflation, byYear);
    if (factor === 1) return result;
    const money = (value: number | null) => (value === null ? null : value * factor);
    return {
      ...result,
      amounts: scaled(result.amounts, factor),
      budget: scaled(result.budget, factor),
      planned: result.planned && scaled(result.planned, factor),
      income: result.income * factor,
      expenses: result.expenses * factor,
      invested: result.invested * factor,
      remaining: result.remaining * factor,
      balances: scaled(result.balances, factor),
      netWorth: result.netWorth * factor,
      plannedCash: money(result.plannedCash),
      deviation: money(result.deviation),
      investmentGains: money(result.investmentGains),
      debts: Object.fromEntries(Object.entries(result.debts).map(([loanId, row]) => [loanId, {
        ...row, balance: row.balance * factor, interest: row.interest * factor, capital: row.capital * factor, extra: row.extra * factor, fee: row.fee * factor,
      }])),
      debt: result.debt * factor,
      property: result.property * factor,
    };
  });
}

/** Months that have ended and are not closed yet, oldest first. Empty before the first close. */
export function monthsWaiting(data: FinplanData, today: Month): Month[] {
  const next = nextMonthToClose(data);
  const waiting: Month[] = [];
  for (let month = next; month !== undefined && month < today; month = addMonths(month, 1)) waiting.push(month);
  return waiting;
}

export interface Adjustment {
  /** Added to the yearly return of every investment that has one, from the start month on. */
  returns?: number;
  /** Added to the yearly growth of every expense category. */
  expenseGrowth?: number;
  /** Added to the yearly growth of every income category. */
  incomeGrowth?: number;
  /** A fixed amount added to a category every month. */
  extra?: { categoryId: string; amount: number }[];
}

const EVERY_MONTH = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

/** Shifts a rate from a month on: later entries move with it, earlier ones stay, so the past is not rewritten. */
function shiftRates<T extends { from: Month }>(
  items: T[],
  from: Month,
  delta: number,
  rateOf: (item: T) => number | undefined,
  withRate: (item: T | undefined, rate: number, template: T | undefined) => T,
): T[] {
  const sorted = items.slice().sort((a, b) => (a.from < b.from ? -1 : 1));
  const current = sorted.filter((item) => item.from <= from && rateOf(item) !== undefined).at(-1);
  const currentRate = (current ? rateOf(current) : undefined) ?? 0;
  const result = sorted.map((item) => {
    const rate = rateOf(item);
    if (item.from < from) return item;
    if (item.from === from) return withRate(item, (rate ?? currentRate) + delta, current);
    return rate === undefined ? item : withRate(item, rate + delta, current);
  });
  if (!sorted.some((item) => item.from === from)) result.push(withRate(undefined, currentRate + delta, current));
  return result;
}

/**
 * Projects a scenario with its assumptions shifted from a month on, without touching the data.
 * Used for "what if" figures: a range of returns, or what one more point of growth does.
 */
export function projectVariant(data: FinplanData, scenarioId: string, from: Month, adjustment: Adjustment): MonthResult[] {
  const effective = effectiveScenario(data, scenarioId);
  let rules: Rule[] = effective.rules;
  const shiftKind = (kind: Category['kind'], delta: number | undefined) => {
    if (!delta) return;
    for (const category of data.categories.filter((c) => c.kind === kind)) {
      const own = rules.filter((r) => r.categoryId === category.id);
      if (own.length === 0) continue;
      const shifted = shiftRates(own, from, delta, (r) => r.annualGrowth ?? (r.growsWithInflation === undefined ? undefined : 0), (rule, annualGrowth) => (
        rule ? { ...rule, annualGrowth } : { id: `variant-${category.id}`, categoryId: category.id, from, annualGrowth }
      ));
      rules = [...rules.filter((r) => r.categoryId !== category.id), ...shifted];
    }
  };
  shiftKind('expense', adjustment.expenseGrowth);
  shiftKind('income', adjustment.incomeGrowth);

  let assetGrowth: AssetGrowth[] = effective.assetGrowth;
  if (adjustment.returns) {
    const delta = adjustment.returns;
    const assetIds = [...new Set(assetGrowth.map((g) => g.assetId))];
    assetGrowth = assetIds.flatMap((assetId) => shiftRates(
      effective.assetGrowth.filter((g) => g.assetId === assetId), from, delta, (g) => g.annualRate,
      (item, annualRate, template) => (
        item ? { ...item, annualRate } : { id: `variant-${assetId}`, assetId, from, annualRate, compounding: template?.compounding ?? 'monthly' }
      ),
    ));
  }

  const events: PlannedEvent[] = [
    ...effective.events,
    ...(adjustment.extra ?? []).map((extra, index): PlannedEvent => ({
      id: `variant-extra-${index}`, name: 'Variant', categoryId: extra.categoryId, amount: extra.amount,
      recurrence: 'yearly', from, monthsOfYear: EVERY_MONTH,
    })),
  ];

  const variantId = `variant-of-${scenarioId}`;
  return project(
    { ...data, scenarios: [...data.scenarios, { id: variantId, name: variantId, rules, events, assetGrowth, repayments: effective.repayments, sweeps: effective.sweeps }] },
    variantId,
  );
}

export interface AssetReturn {
  assetId: string;
  year: number;
  /** The recorded balances the figures run between. */
  from: Month;
  to: Month;
  months: number;
  start: number;
  end: number;
  contributions: number;
  /** End minus start minus the money put in. */
  gain: number;
  /** Gain over the money that was invested, each contribution weighted by the time it was in. Not annualised. */
  rate: number | null;
}

interface Observation {
  month: Month;
  balance: number;
}

function observations(data: FinplanData, assetId: string): Observation[] {
  return data.months
    .filter((m) => m.closed && m.balances?.[assetId] !== undefined)
    .map((m) => ({ month: m.month, balance: m.balances![assetId]! }))
    .sort((a, b) => (a.month < b.month ? -1 : 1));
}

function returnBetween(data: FinplanData, results: MonthResult[], assetId: string, start: Observation, end: Observation) {
  const categories = data.categories.filter((c) => c.kind === 'investment' && c.assetId === assetId);
  const months = monthIndex(end.month) - monthIndex(start.month);
  let contributions = 0;
  let weighted = 0;
  for (const result of results) {
    if (result.month <= start.month || result.month > end.month) continue;
    const amount = categories.reduce((sum, c) => sum + (result.amounts[c.id] ?? 0), 0);
    const position = monthIndex(result.month) - monthIndex(start.month);
    contributions += amount;
    weighted += amount * ((months - position + 0.5) / months);
  }
  const gain = end.balance - start.balance - contributions;
  const capital = start.balance + weighted;
  return { months, contributions, gain, rate: capital > 0 ? gain / capital : null };
}

/** What each investment really returned in each year, from the balances recorded at month close. */
export function assetReturns(data: FinplanData, results: MonthResult[]): AssetReturn[] {
  const returns: AssetReturn[] = [];
  for (const asset of data.assets.filter((a) => a.kind === 'investment')) {
    const points = observations(data, asset.id);
    for (const year of [...new Set(points.map((p) => yearOf(p.month)))]) {
      const inYear = points.filter((p) => yearOf(p.month) === year);
      const start = points.filter((p) => yearOf(p.month) < year).at(-1) ?? inYear[0]!;
      const end = inYear.at(-1)!;
      if (start.month === end.month) continue;
      returns.push({
        assetId: asset.id, year, from: start.month, to: end.month, start: start.balance, end: end.balance,
        ...returnBetween(data, results, asset.id, start, end),
      });
    }
  }
  return returns;
}

/** The yearly rate an investment has really given since the first recorded balance. Null with less than two balances. */
export function annualisedReturn(data: FinplanData, results: MonthResult[], assetId: string): { rate: number; months: number } | null {
  const all = observations(data, assetId);
  // Months with nothing invested yet would dilute the yearly rate, so the count starts at the last empty balance.
  const firstWithMoney = all.findIndex((p) => p.balance !== 0);
  const points = all.slice(Math.max(0, firstWithMoney - 1));
  const start = points[0];
  const end = points.at(-1);
  if (!start || !end || start.month === end.month) return null;
  const { rate, months } = returnBetween(data, results, assetId, start, end);
  if (rate === null || rate <= -1) return null;
  return { rate: Math.pow(1 + rate, 12 / months) - 1, months };
}

/** The yearly return a scenario assumes for an investment in a month. */
export function assumedReturn(data: FinplanData, scenarioId: string, assetId: string, month: Month): number | null {
  const growth = effectiveScenario(data, scenarioId).assetGrowth
    .filter((g) => g.assetId === assetId && g.from <= month)
    .sort((a, b) => (a.from < b.from ? -1 : 1))
    .at(-1);
  return growth ? growth.annualRate : null;
}

export interface CategoryReview {
  categoryId: string;
  actual: number;
  /** The same months of the year before; null unless every one of them is closed. */
  previous: number | null;
  /** The plan kept at close, over the months that have one. */
  planned: number | null;
  /** What was real in those same months, to compare like with like. */
  actualInPlannedMonths: number;
}

export interface YearReview {
  year: number;
  /** The closed months of the year. */
  months: Month[];
  plannedMonths: number;
  comparable: boolean;
  income: number;
  expenses: number;
  invested: number;
  remaining: number;
  savingsRate: number | null;
  previous: { income: number; expenses: number; invested: number; remaining: number } | null;
  netWorthEnd: number;
  /** Change since the month before the first one counted; with what explains it. */
  netWorthChange: number;
  saved: number;
  investmentGains: number;
  unexplained: number;
  categories: CategoryReview[];
}

/** A closed year (or the closed part of one) against the year before and against the plan. */
export function yearReview(data: FinplanData, results: MonthResult[], year: number): YearReview | null {
  const closed = results.filter((r) => r.status === 'closed');
  const byMonth = new Map(closed.map((r) => [r.month, r]));
  const current = closed.filter((r) => yearOf(r.month) === year);
  if (current.length === 0) return null;
  const earlier = current.map((r) => byMonth.get(addMonths(r.month, -12)));
  const previous = earlier.every((r) => r !== undefined) ? (earlier as MonthResult[]) : null;
  const withPlan = current.filter((r) => r.planned !== null);
  const sum = (list: MonthResult[], pick: (r: MonthResult) => number) => list.reduce((total, r) => total + pick(r), 0);
  const totals = (list: MonthResult[]) => ({
    income: sum(list, (r) => r.income),
    expenses: sum(list, (r) => r.expenses),
    invested: sum(list, (r) => r.invested),
    remaining: sum(list, (r) => r.remaining),
  });

  // The very first month of the history has nothing before it, so the change is counted from it.
  const counted = current.filter((r) => r.investmentGains !== null);
  const before = byMonth.get(addMonths(current[0]!.month, -1)) ?? current[0]!;
  const now = totals(current);

  return {
    year,
    months: current.map((r) => r.month),
    plannedMonths: withPlan.length,
    comparable: previous !== null,
    ...now,
    savingsRate: now.income !== 0 ? (now.remaining + now.invested) / now.income : null,
    previous: previous && totals(previous),
    netWorthEnd: current.at(-1)!.netWorth,
    netWorthChange: current.at(-1)!.netWorth - before.netWorth,
    saved: sum(counted, (r) => r.remaining + r.invested),
    investmentGains: sum(counted, (r) => r.investmentGains ?? 0),
    unexplained: sum(counted, (r) => r.deviation ?? 0),
    categories: data.categories.map((category) => ({
      categoryId: category.id,
      actual: sum(current, (r) => r.amounts[category.id] ?? 0),
      previous: previous && sum(previous, (r) => r.amounts[category.id] ?? 0),
      planned: withPlan.length > 0 ? sum(withPlan, (r) => r.planned![category.id] ?? 0) : null,
      actualInPlannedMonths: sum(withPlan, (r) => r.amounts[category.id] ?? 0),
    })),
  };
}

export interface GoalStatus {
  /** Null when it cannot be worked out yet (an emergency goal with no closed month). */
  target: number | null;
  /** The value at the last closed month. */
  current: number | null;
  /** Between 0 and 1. */
  progress: number | null;
  /** The first month, from the last closed one on, in which the projection reaches the target. */
  reachedMonth: Month | null;
  /** Only when the goal has a date. */
  onTime: boolean | null;
}

/** Average monthly spending over the last closed months (twelve at most). */
export function averageExpenses(results: MonthResult[]): number | null {
  const recent = results.filter((r) => r.status === 'closed').slice(-12);
  return recent.length === 0 ? null : recent.reduce((total, r) => total + r.expenses, 0) / recent.length;
}

export function goalStatus(data: FinplanData, goal: Goal, results: MonthResult[]): GoalStatus {
  const cashId = data.assets.find((a) => a.kind === 'cash')?.id ?? '';
  const average = averageExpenses(results);
  const target = goal.kind === 'emergency'
    ? (average === null || goal.months === undefined ? null : average * goal.months)
    : (goal.amount ?? null);
  const value = (result: MonthResult): number => {
    if (goal.kind === 'netWorth') return result.netWorth;
    return result.balances[goal.kind === 'asset' ? (goal.assetId ?? '') : cashId] ?? 0;
  };
  const last = lastClosedMonth(data);
  const now = results.find((r) => r.month === last);
  const current = now ? value(now) : null;
  if (target === null) return { target, current, progress: null, reachedMonth: null, onTime: null };

  const reached = results.find((r) => (last === undefined || r.month >= last) && value(r) >= target);
  return {
    target,
    current,
    progress: current === null ? null : Math.max(0, Math.min(1, target > 0 ? current / target : 1)),
    reachedMonth: reached?.month ?? null,
    onTime: goal.by ? reached !== undefined && reached.month <= goal.by : null,
  };
}
