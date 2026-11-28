import { describe, expect, it } from 'vitest';
import { project } from '../src/domain/engine';
import {
  againstYearBefore, incomeSplit, monthsCovered, paidInAgainstBalance, planGaps, savingsSeries, spendingPattern, worthBridge,
} from '../src/domain/insights';
import { addMonths } from '../src/domain/month';
import { parseData, type FinplanData } from '../src/domain/schema';

/**
 * Fourteen closed months from October 2025. Every month: salary 2000, food 600, fun 200, saving 100,
 * so 1100 stays in the account; the funds also gain 10 a month. Food is 900 in the last month,
 * which is the only one with a plan (food 700).
 */
function history(): FinplanData {
  const months = Array.from({ length: 14 }, (_, index) => {
    const last = index === 13;
    return {
      month: addMonths('2025-10', index),
      closed: true,
      amounts: { salary: 2000, food: last ? 900 : 600, fun: 200, saving: 100 },
      balances: { cash: 5000 + 1100 * index - (last ? 300 : 0), funds: 1000 + 110 * index },
      ...(last ? { planned: { salary: 2000, food: 700, fun: 250, saving: 100 } } : {}),
    };
  });
  return parseData({
    schemaVersion: 1,
    revision: 0,
    updatedAt: '2026-12-01T00:00:00.000Z',
    settings: { horizon: '2027-12' },
    assets: [
      { id: 'cash', name: 'Cash', kind: 'cash' },
      { id: 'funds', name: 'Funds', kind: 'investment' },
    ],
    categories: [
      { id: 'salary', name: 'Salary', kind: 'income' },
      { id: 'food', name: 'Food', kind: 'expense', group: 'needs' },
      { id: 'fun', name: 'Fun', kind: 'expense', group: 'wants' },
      { id: 'unused', name: 'Unused', kind: 'expense', group: 'extras' },
      { id: 'saving', name: 'Saving', kind: 'investment', assetId: 'funds' },
    ],
    months,
    scenarios: [{ id: 'base', name: 'Base', rules: [{ id: 'r1', categoryId: 'salary', from: '2026-12', monthlyAmount: 2000 }], events: [], assetGrowth: [] }],
  });
}

const data = history();
const results = project(data, 'base');
const LAST = '2026-11';

describe('savings rate', () => {
  it('gives the rate of each closed month and a trailing rate once there are three months', () => {
    const series = savingsSeries(results);
    expect(series).toHaveLength(14);
    expect(series[0]).toEqual({ month: '2025-10', rate: 0.6, rolling: null });
    expect(series[2]!.rolling).toBeCloseTo(0.6);
    expect(series.at(-1)!.rate).toBeCloseTo(0.45);
    // Twelve months of income, eleven with 1200 saved and one with 900.
    expect(series.at(-1)!.rolling).toBeCloseTo((11 * 1200 + 900) / (12 * 2000));
  });
});

describe('income split', () => {
  it('splits each month into shares that add up to the income', () => {
    const last = incomeSplit(data, results).at(-1)!;
    expect(last).toMatchObject({ month: LAST, income: 2000, needs: 0.45, wants: 0.1, extras: 0, other: 0, invested: 0.05 });
    expect(last.needs + last.wants + last.extras + last.other + last.invested + last.remaining).toBeCloseTo(1);
  });
});

describe('spending pattern', () => {
  it('compares each month with the average of its category and drops categories never used', () => {
    const pattern = spendingPattern(data, results.filter((r) => r.month >= '2026-06'));
    expect(pattern.map((p) => p.categoryId)).toEqual(['food', 'fun']);
    const food = pattern[0]!;
    expect(food.average).toBeCloseTo(650);
    expect(food.cells.at(-1)).toMatchObject({ month: LAST, amount: 900 });
    expect(food.cells.at(-1)!.ratio).toBeCloseTo(900 / 650 - 1);
    expect(pattern[1]!.cells.every((cell) => cell.ratio === 0)).toBe(true);
  });
});

describe('plan gaps', () => {
  it('counts only the months that kept a plan', () => {
    const gaps = planGaps(data, results);
    expect(gaps.months).toBe(1);
    expect(gaps.categories).toEqual([
      { categoryId: 'food', planned: 700, actual: 900, gap: 200, monthsOver: 1 },
      { categoryId: 'fun', planned: 250, actual: 200, gap: -50, monthsOver: 0 },
    ]);
  });
});

describe('net worth bridge', () => {
  it('explains the change from the month before the period to its end', () => {
    const bridge = worthBridge(results, '2026-09', LAST)!;
    expect(bridge.from).toBe('2026-08');
    expect(bridge.start).toBe(5000 + 1100 * 10 + 1000 + 110 * 10);
    expect(bridge.saved).toBe(1200 + 1200 + 900);
    expect(bridge.gains).toBeCloseTo(30);
    expect(bridge.unexplained).toBeCloseTo(0);
    expect(bridge.start + bridge.saved + bridge.gains + bridge.unexplained).toBeCloseTo(bridge.end);
  });

  it('starts at the first month when nothing is recorded before the period', () => {
    const bridge = worthBridge(results, '2025-01', '2025-12')!;
    expect(bridge.from).toBe('2025-10');
    expect(bridge.saved).toBe(2400);
    expect(worthBridge(results, '2025-10', '2025-10')).toBeNull();
  });
});

describe('money put in against balance', () => {
  it('treats the first balance as money put in and adds the contributions after it', () => {
    const points = paidInAgainstBalance(data, results, ['funds']);
    expect(points[0]).toEqual({ month: '2025-10', balance: 1000, paidIn: 1000, gain: 0 });
    expect(points.at(-1)).toEqual({ month: LAST, balance: 2430, paidIn: 2300, gain: 130 });
  });

  it('goes on into the forecast when asked to', () => {
    const points = paidInAgainstBalance(data, results, ['funds'], true);
    const forecast = results.filter((r) => r.status === 'forecast');
    const category = data.categories.find((c) => c.assetId === 'funds')!.id;
    expect(points).toHaveLength(results.length);
    expect(points.at(-1)!.paidIn).toBeCloseTo(2300 + forecast.reduce((total, r) => total + (r.amounts[category] ?? 0), 0));
    expect(points.at(-1)!.gain).toBeCloseTo(results.at(-1)!.balances.funds! - points.at(-1)!.paidIn);
  });
});

describe('against the year before', () => {
  it('compares only the months that are closed in both years', () => {
    const months = results.filter((r) => r.status === 'closed').slice(-12).map((r) => r.month);
    const change = againstYearBefore(data, results, months);
    expect(change.months).toBe(2);
    expect(change.categories).toEqual([
      { categoryId: 'food', current: 1500, previous: 1200, change: 300 },
      { categoryId: 'fun', current: 400, previous: 400, change: 0 },
    ]);
  });
});

describe('months covered', () => {
  it('divides the cash balance by the average spending of the last months', () => {
    const cover = monthsCovered(data, results);
    expect(cover[1]!.months).toBeNull();
    expect(cover[2]!.months).toBeCloseTo(7200 / 800);
    expect(cover.at(-1)!.months).toBeCloseTo(19000 / 825);
  });
});
