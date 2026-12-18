import { addMonths, monthOfYear, monthRange, yearOf, type Month } from './month';
import { inflationOf, priceFactor } from './inflation';
import { homeValuer, loanRateAt, loanSchedule, type DebtResult } from './loans';
import type { AssetGrowth, FinplanData, MonthRecord, PlannedEvent, Repayment, Rule, Scenario, Sweep } from './schema';

export { inflationOf };

export interface MonthResult {
  month: Month;
  /** closed: real values. forecast: the plan, with any manual override of that month. */
  status: 'closed' | 'forecast';
  /** Amount per category: real when closed, planned otherwise. */
  amounts: Record<string, number>;
  /** What the rules and events alone give for the month, to compare against real values. */
  budget: Record<string, number>;
  /** The plan to compare with: the budget, or for a closed month the plan kept when it was closed (null when none was kept). */
  planned: Record<string, number> | null;
  income: number;
  /** Spending, without the money moved to investments. */
  expenses: number;
  invested: number;
  /** Income minus expenses minus investments: what stays in the cash account. */
  remaining: number;
  balances: Record<string, number>;
  netWorth: number;
  /** Previous cash balance plus this month's remaining. */
  plannedCash: number | null;
  /** Closed months only: real cash balance minus plannedCash, the money the records do not explain. */
  deviation: number | null;
  /** What the investments gained or lost in value, apart from the money put in. Null in the first month. */
  investmentGains: number | null;
  savingsRate: number | null;
  /** Each loan in the month, from the month the loan starts until it is repaid. */
  debts: Record<string, DebtResult>;
  /** What is owed on every loan. Not part of netWorth. */
  debt: number;
  /** What the homes that secure the loans are worth. Not part of netWorth. */
  property: number;
}

/** Net worth with the homes added and the loans taken off. */
export const worthWithHome = (result: MonthResult): number => result.netWorth + result.property - result.debt;

export interface EffectiveScenario {
  rules: Rule[];
  events: PlannedEvent[];
  assetGrowth: AssetGrowth[];
  repayments: Repayment[];
  sweeps: Sweep[];
}

export function findScenario(data: FinplanData, scenarioId: string): Scenario {
  const scenario = data.scenarios.find((s) => s.id === scenarioId);
  if (!scenario) throw new Error(`Unknown scenario "${scenarioId}"`);
  return scenario;
}

/** A scenario merged with its parent: same category and start month replaces, the rest adds. */
export function effectiveScenario(data: FinplanData, scenarioId: string): EffectiveScenario {
  const scenario = findScenario(data, scenarioId);
  const parent = scenario.parentId ? findScenario(data, scenario.parentId) : undefined;
  if (!parent) return { rules: scenario.rules, events: scenario.events, assetGrowth: scenario.assetGrowth, repayments: scenario.repayments ?? [], sweeps: scenario.sweeps ?? [] };

  const rules = new Map(parent.rules.map((r) => [`${r.categoryId}|${r.from}`, r]));
  for (const rule of scenario.rules) rules.set(`${rule.categoryId}|${rule.from}`, rule);
  const growth = new Map(parent.assetGrowth.map((g) => [`${g.assetId}|${g.from}`, g]));
  for (const item of scenario.assetGrowth) growth.set(`${item.assetId}|${item.from}`, item);
  const disabled = new Set(scenario.disabledEventIds ?? []);
  return {
    rules: [...rules.values()],
    events: [...parent.events.filter((e) => !disabled.has(e.id)), ...scenario.events],
    assetGrowth: [...growth.values()],
    repayments: [...(parent.repayments ?? []), ...(scenario.repayments ?? [])],
    sweeps: [...(parent.sweeps ?? []), ...(scenario.sweeps ?? [])],
  };
}

export function eventHappensIn(event: PlannedEvent, month: Month): boolean {
  if (event.recurrence === 'once') return event.from === month;
  if (month < event.from || (event.until !== undefined && month > event.until)) return false;
  return event.monthsOfYear?.includes(monthOfYear(month)) ?? false;
}

export const lastClosedMonth = (data: FinplanData): Month | undefined =>
  data.months.filter((m) => m.closed).map((m) => m.month).sort().at(-1);

export const firstRecordedMonth = (data: FinplanData): Month | undefined =>
  data.months.map((m) => m.month).sort()[0];

/** The month to close next: the one after the last closed month. */
export const nextMonthToClose = (data: FinplanData): Month | undefined => {
  const last = lastClosedMonth(data);
  return last ? addMonths(last, 1) : undefined;
};

const earliest = (months: Month[]): Month | undefined => months.slice().sort()[0];

/**
 * Every early repayment of a scenario: the ones written down, and the one each yearly sweep of the account gives.
 * A sweep is worked out from the cash the plan leaves in its month, so each one takes the earlier ones into account.
 */
export function plannedRepayments(data: FinplanData, scenarioId: string): Repayment[] {
  const { repayments, sweeps } = effectiveScenario(data, scenarioId);
  const cash = data.assets.find((a) => a.kind === 'cash');
  if (sweeps.length === 0 || !cash) return repayments;

  const lastClosed = lastClosedMonth(data) ?? '';
  const due = sweeps.flatMap((sweep) => {
    const first = sweep.from > lastClosed ? sweep.from : addMonths(lastClosed, 1);
    const last = sweep.until !== undefined && sweep.until < data.settings.horizon ? sweep.until : data.settings.horizon;
    return first > last ? [] : monthRange(first, last).filter((month) => monthOfYear(month) === sweep.monthOfYear).map((month) => ({ month, sweep }));
  }).sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));

  let all = repayments;
  const repaid = new Set<string>();
  for (const { month, sweep } of due) {
    const loan = data.loans?.find((item) => item.id === sweep.loanId);
    if (!loan || repaid.has(loan.id)) continue;
    const row = projectWith(data, scenarioId, all).find((r) => r.month === month);
    const owed = row?.debts[loan.id]?.balance ?? 0;
    if (owed <= 0) {
      if (month > loan.from) repaid.add(loan.id);
      continue;
    }
    const keep = sweep.keep * (sweep.keepInMoneyOf ? priceFactor(data, sweep.keepInMoneyOf, month) : 1);
    // The fee leaves the account too, so the account ends the month on the amount to keep.
    const fee = loanRateAt(loan, month).earlyRepaymentFee ?? 0;
    const amount = Math.min((row!.balances[cash.id]! - keep) / (1 + fee), owed);
    if (amount < 0.005) continue;
    all = [...all, { id: `${sweep.id}-${month}`, loanId: loan.id, amount, recurrence: 'once', from: month, effect: sweep.effect }];
  }
  return all;
}

/**
 * Projects every month from the first record to the horizon.
 * Pure: the same data and scenario always give the same result, and nothing is rounded on the way.
 */
export function project(data: FinplanData, scenarioId: string): MonthResult[] {
  return projectWith(data, scenarioId, plannedRepayments(data, scenarioId));
}

function projectWith(data: FinplanData, scenarioId: string, repayments: Repayment[]): MonthResult[] {
  const { rules, events, assetGrowth } = effectiveScenario(data, scenarioId);
  const loans = (data.loans ?? []).map((loan) => ({ loan, home: homeValuer(data, loan), rows: new Map(loanSchedule(data, loan, repayments).map((row) => [row.month, row])) }));
  const records = new Map<Month, MonthRecord>(data.months.map((m) => [m.month, m]));
  const firstRecord = firstRecordedMonth(data);
  const firstPlanned = earliest([...rules.map((r) => r.from), ...events.map((e) => e.from)]);
  const outputFrom = firstRecord ?? firstPlanned;
  if (!outputFrom) return [];

  const lastRecord = data.months.map((m) => m.month).sort().at(-1) ?? outputFrom;
  const end = data.settings.horizon > lastRecord ? data.settings.horizon : lastRecord;
  const start = firstPlanned && firstPlanned < outputFrom ? firstPlanned : outputFrom;

  const rulesByMonth = new Map<string, Rule>(rules.map((r) => [`${r.categoryId}|${r.from}`, r]));
  const growthByAsset = new Map<string, AssetGrowth[]>();
  for (const item of assetGrowth) {
    growthByAsset.set(item.assetId, [...(growthByAsset.get(item.assetId) ?? []), item]);
  }
  for (const list of growthByAsset.values()) list.sort((a, b) => (a.from < b.from ? -1 : 1));

  const cash = data.assets.find((a) => a.kind === 'cash');
  const investments = data.assets.filter((a) => a.kind === 'investment');
  const base: Record<string, number | undefined> = {};
  const growthRate: Record<string, number> = {};
  const withInflation: Record<string, boolean> = {};
  let previous: MonthResult | undefined;
  const results: MonthResult[] = [];

  for (const month of monthRange(start, end)) {
    for (const category of data.categories) {
      const isGrowthMonth = monthOfYear(month) === (category.paidMonthAfter ? 2 : 1);
      const rule = rulesByMonth.get(`${category.id}|${month}`);
      if (rule?.growsWithInflation !== undefined) {
        withInflation[category.id] = rule.growsWithInflation;
        growthRate[category.id] = rule.annualGrowth ?? 0;
      } else if (rule?.annualGrowth !== undefined) growthRate[category.id] = rule.annualGrowth;
      if (rule?.monthlyAmount !== undefined) {
        base[category.id] = rule.monthlyAmount;
      } else if (isGrowthMonth && base[category.id] !== undefined) {
        const inflation = withInflation[category.id] ? inflationOf(data, month) : 0;
        base[category.id] = base[category.id]! * (1 + inflation + (growthRate[category.id] ?? 0));
      }
    }
    if (month < outputFrom) continue;

    const budget: Record<string, number> = {};
    for (const category of data.categories) budget[category.id] = base[category.id] ?? 0;
    for (const event of events) {
      if (!eventHappensIn(event, month) || budget[event.categoryId] === undefined) continue;
      const basedOn = event.basedOnCategoryId ? (base[event.basedOnCategoryId] ?? 0) : 0;
      budget[event.categoryId] = budget[event.categoryId]! + event.amount + basedOn;
    }

    const debts: Record<string, DebtResult> = {};
    let debt = 0;
    let property = 0;
    for (const { loan, home, rows } of loans) {
      if (month < loan.from) continue;
      property += home(month) ?? 0;
      const row = rows.get(month);
      if (!row) continue;
      debts[loan.id] = row;
      debt += row.balance;
      if (loan.categoryId && budget[loan.categoryId] !== undefined) budget[loan.categoryId]! += row.interest + row.capital + row.extra + row.fee;
    }

    const record = records.get(month);
    const closed = record?.closed === true;
    const amounts: Record<string, number> = {};
    for (const category of data.categories) {
      const recorded = record?.amounts[category.id];
      amounts[category.id] = closed ? (recorded ?? 0) : (recorded ?? budget[category.id]!);
    }

    let income = 0;
    let expenses = 0;
    let invested = 0;
    for (const category of data.categories) {
      const amount = amounts[category.id]!;
      if (category.kind === 'income') income += amount;
      else if (category.kind === 'expense') expenses += amount;
      else invested += amount;
    }
    const remaining = income - expenses - invested;

    const balances: Record<string, number> = {};
    let plannedCash: number | null = null;
    let deviation: number | null = null;
    if (cash) {
      const previousCash = previous?.balances[cash.id];
      plannedCash = previousCash === undefined ? null : previousCash + remaining;
      const realCash = closed ? record?.balances?.[cash.id] : undefined;
      balances[cash.id] = realCash ?? plannedCash ?? remaining;
      if (realCash !== undefined && plannedCash !== null) deviation = realCash - plannedCash;
    }
    let investmentGains: number | null = previous ? 0 : null;
    for (const asset of investments) {
      let contribution = 0;
      for (const category of data.categories) {
        if (category.kind === 'investment' && category.assetId === asset.id) contribution += amounts[category.id]!;
      }
      const before = previous?.balances[asset.id] ?? 0;
      const real = closed ? record?.balances?.[asset.id] : undefined;
      if (real !== undefined) {
        balances[asset.id] = real;
      } else {
        const growth = growthByAsset.get(asset.id)?.filter((g) => g.from <= month).at(-1);
        let factor = 1;
        if (growth?.compounding === 'monthly') factor = Math.pow(1 + growth.annualRate, 1 / 12);
        else if (growth && monthOfYear(month) === 12) factor = 1 + growth.annualRate;
        balances[asset.id] = (contribution + before) * factor;
      }
      if (investmentGains !== null) investmentGains += balances[asset.id]! - before - contribution;
    }

    let planned: Record<string, number> | null = budget;
    if (closed) {
      const kept = record?.planned;
      planned = kept ? Object.fromEntries(data.categories.map((c) => [c.id, kept[c.id] ?? 0])) : null;
    }

    let netWorth = 0;
    for (const asset of data.assets) netWorth += balances[asset.id] ?? 0;

    const result: MonthResult = {
      month,
      status: closed ? 'closed' : 'forecast',
      amounts,
      budget,
      planned,
      income,
      expenses,
      invested,
      remaining,
      balances,
      netWorth,
      plannedCash,
      deviation,
      investmentGains,
      savingsRate: income !== 0 ? (remaining + invested) / income : null,
      debts,
      debt,
      property,
    };
    results.push(result);
    previous = result;
  }
  return results;
}

export interface YearSummary {
  year: number;
  /** Number of months of that year in the projection (fewer than 12 at the edges). */
  months: number;
  closedMonths: number;
  income: number;
  expenses: number;
  invested: number;
  remaining: number;
  savingsRate: number | null;
  /** Balances at the end of the last month of the year. */
  balances: Record<string, number>;
  /** Accounts and investments. */
  netWorth: number;
  /** Net worth with the home and the debt. */
  worth: number;
}

export function summarizeYears(results: MonthResult[]): YearSummary[] {
  const years = new Map<number, YearSummary>();
  for (const result of results) {
    const year = yearOf(result.month);
    const summary = years.get(year) ?? {
      year, months: 0, closedMonths: 0, income: 0, expenses: 0, invested: 0, remaining: 0,
      savingsRate: null, balances: {}, netWorth: 0, worth: 0,
    };
    summary.months += 1;
    if (result.status === 'closed') summary.closedMonths += 1;
    summary.income += result.income;
    summary.expenses += result.expenses;
    summary.invested += result.invested;
    summary.remaining += result.remaining;
    summary.balances = result.balances;
    summary.netWorth = result.netWorth;
    summary.worth = worthWithHome(result);
    years.set(year, summary);
  }
  for (const summary of years.values()) {
    summary.savingsRate = summary.income !== 0 ? (summary.remaining + summary.invested) / summary.income : null;
  }
  return [...years.values()].sort((a, b) => a.year - b.year);
}
