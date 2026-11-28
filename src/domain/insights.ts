import type { MonthResult } from './engine';
import { addMonths, type Month } from './month';
import type { FinplanData } from './schema';

/** Figures for the analysis screen. Every function reads closed months only and ignores the forecast. */
const closedOf = (results: MonthResult[]): MonthResult[] => results.filter((r) => r.status === 'closed');
const sum = <T>(list: T[], pick: (item: T) => number): number => list.reduce((total, item) => total + pick(item), 0);

/** A trailing average needs a few months before it means anything. */
const MIN_WINDOW = 3;

export interface SavingsPoint {
  month: Month;
  /** What was left or invested, over the income of the month. */
  rate: number | null;
  /** The same over the last months together (twelve at most), null while there are fewer than three. */
  rolling: number | null;
}

export function savingsSeries(results: MonthResult[], window = 12): SavingsPoint[] {
  const closed = closedOf(results);
  return closed.map((result, index) => {
    const recent = closed.slice(Math.max(0, index - window + 1), index + 1);
    const income = sum(recent, (r) => r.income);
    return {
      month: result.month,
      rate: result.income > 0 ? (result.remaining + result.invested) / result.income : null,
      rolling: recent.length >= MIN_WINDOW && income > 0 ? sum(recent, (r) => r.remaining + r.invested) / income : null,
    };
  });
}

export interface IncomeSplit {
  month: Month;
  income: number;
  /** Shares of the month's income. They add up to 1; remaining is negative when the month spent more than it earned. */
  needs: number;
  wants: number;
  extras: number;
  /** Expenses of categories with no group. */
  other: number;
  invested: number;
  remaining: number;
}

/** Where each month's income went. Months with no income are left out. */
export function incomeSplit(data: FinplanData, results: MonthResult[]): IncomeSplit[] {
  const expenses = data.categories.filter((c) => c.kind === 'expense');
  return closedOf(results).filter((r) => r.income > 0).map((result) => {
    const share = (group: string | undefined) =>
      sum(expenses.filter((c) => c.group === group), (c) => result.amounts[c.id] ?? 0) / result.income;
    return {
      month: result.month,
      income: result.income,
      needs: share('needs'),
      wants: share('wants'),
      extras: share('extras'),
      other: share(undefined),
      invested: result.invested / result.income,
      remaining: result.remaining / result.income,
    };
  });
}

export interface CategoryPattern {
  categoryId: string;
  /** Monthly average over the months given. */
  average: number;
  /** ratio: how far the month is from the average (0.5 is 50% above), null when the average is zero. */
  cells: Array<{ month: Month; amount: number; ratio: number | null }>;
}

/** Each expense category month by month against its own average. Categories with no spending are left out. */
export function spendingPattern(data: FinplanData, results: MonthResult[]): CategoryPattern[] {
  const closed = closedOf(results);
  if (closed.length === 0) return [];
  return data.categories.filter((c) => c.kind === 'expense').flatMap((category) => {
    const amounts = closed.map((r) => r.amounts[category.id] ?? 0);
    if (amounts.every((amount) => Math.abs(amount) < 0.005)) return [];
    const average = sum(amounts, (amount) => amount) / amounts.length;
    return [{
      categoryId: category.id,
      average,
      cells: closed.map((r, index) => ({
        month: r.month,
        amount: amounts[index]!,
        ratio: Math.abs(average) < 0.005 ? null : amounts[index]! / average - 1,
      })),
    }];
  });
}

export interface PlanGap {
  categoryId: string;
  planned: number;
  actual: number;
  /** Actual minus planned: positive means more was spent than the plan gave. */
  gap: number;
  /** In how many of the months the category went over its plan. */
  monthsOver: number;
}

/** Expense categories against the plan kept at close, over the months that have one. */
export function planGaps(data: FinplanData, results: MonthResult[]): { months: number; categories: PlanGap[] } {
  const withPlan = closedOf(results).filter((r) => r.planned !== null);
  const categories = data.categories.filter((c) => c.kind === 'expense').map((category) => {
    const planned = sum(withPlan, (r) => r.planned![category.id] ?? 0);
    const actual = sum(withPlan, (r) => r.amounts[category.id] ?? 0);
    return {
      categoryId: category.id,
      planned,
      actual,
      gap: actual - planned,
      monthsOver: withPlan.filter((r) => (r.amounts[category.id] ?? 0) - (r.planned![category.id] ?? 0) > 0.5).length,
    };
  });
  return { months: withPlan.length, categories: categories.filter((c) => Math.abs(c.planned) >= 0.005 || Math.abs(c.actual) >= 0.005) };
}

export interface WorthBridge {
  /** The month whose closing net worth is the starting point. */
  from: Month;
  to: Month;
  start: number;
  /** Income minus expenses: what stayed in the account plus what was invested. */
  saved: number;
  gains: number;
  /** Whatever the records do not explain, so that the four figures always add up to the end. */
  unexplained: number;
  end: number;
}

/** What moved net worth between the month before `from` and `to`. */
export function worthBridge(results: MonthResult[], from: Month, to: Month): WorthBridge | null {
  const closed = closedOf(results);
  const period = closed.filter((r) => r.month >= from && r.month <= to);
  if (period.length === 0) return null;
  // With nothing recorded before the period, its first month is the starting point and adds no flows.
  const before = closed.find((r) => r.month === addMonths(period[0]!.month, -1));
  const counted = before ? period : period.slice(1);
  if (counted.length === 0) return null;
  const start = (before ?? period[0]!).netWorth;
  const end = period.at(-1)!.netWorth;
  const saved = sum(counted, (r) => r.remaining + r.invested);
  const gains = sum(counted, (r) => r.investmentGains ?? 0);
  return { from: (before ?? period[0]!).month, to: period.at(-1)!.month, start, saved, gains, unexplained: end - start - saved - gains, end };
}

export interface PaidInPoint {
  month: Month;
  balance: number;
  /** The first recorded balance plus everything put in since. */
  paidIn: number;
  /** Balance minus paidIn: what the investments themselves added or lost. */
  gain: number;
}

/**
 * How much of the balance of some investments is money put in and how much is return.
 * Closed months only, unless the forecast is asked for too.
 */
export function paidInAgainstBalance(data: FinplanData, results: MonthResult[], assetIds: string[], withForecast = false): PaidInPoint[] {
  const categories = data.categories.filter((c) => c.kind === 'investment' && c.assetId !== undefined && assetIds.includes(c.assetId));
  let paidIn = 0;
  return (withForecast ? results : closedOf(results)).map((result, index) => {
    const balance = sum(assetIds, (id) => result.balances[id] ?? 0);
    paidIn = index === 0 ? balance : paidIn + sum(categories, (c) => result.amounts[c.id] ?? 0);
    return { month: result.month, balance, paidIn, gain: balance - paidIn };
  });
}

export interface YearChange {
  categoryId: string;
  current: number;
  previous: number;
  change: number;
}

/** Expense categories over the given months against the same months one year earlier. Only months with both closed count. */
export function againstYearBefore(data: FinplanData, results: MonthResult[], months: Month[]): { months: number; categories: YearChange[] } {
  const byMonth = new Map(closedOf(results).map((r) => [r.month, r]));
  const pairs = months.flatMap((month) => {
    const current = byMonth.get(month);
    const previous = byMonth.get(addMonths(month, -12));
    return current && previous ? [{ current, previous }] : [];
  });
  const categories = data.categories.filter((c) => c.kind === 'expense').map((category) => {
    const current = sum(pairs, (p) => p.current.amounts[category.id] ?? 0);
    const previous = sum(pairs, (p) => p.previous.amounts[category.id] ?? 0);
    return { categoryId: category.id, current, previous, change: current - previous };
  });
  return { months: pairs.length, categories: categories.filter((c) => Math.abs(c.current) >= 0.005 || Math.abs(c.previous) >= 0.005) };
}

export interface CoverPoint {
  month: Month;
  /** Months of spending the cash account would pay for, at the average of the last months (twelve at most). */
  months: number | null;
}

export function monthsCovered(data: FinplanData, results: MonthResult[], window = 12): CoverPoint[] {
  const cashIds = data.assets.filter((a) => a.kind === 'cash').map((a) => a.id);
  const closed = closedOf(results);
  return closed.map((result, index) => {
    const recent = closed.slice(Math.max(0, index - window + 1), index + 1);
    const average = sum(recent, (r) => r.expenses) / recent.length;
    const cash = sum(cashIds, (id) => result.balances[id] ?? 0);
    return { month: result.month, months: recent.length >= MIN_WINDOW && average > 0 ? cash / average : null };
  });
}
