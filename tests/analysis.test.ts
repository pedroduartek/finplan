import { describe, expect, it } from 'vitest';
import {
  annualisedReturn, assetReturns, assumedReturn, goalStatus, inRealTerms, monthsWaiting, projectVariant, realFactor, yearReview,
} from '../src/domain/analysis';
import { project } from '../src/domain/engine';
import { exampleData } from '../src/domain/example';
import { closeMonth, reopenLastMonth } from '../src/domain/operations';
import { parseData, type FinplanData } from '../src/domain/schema';

/** Two closed months ending in November 2026, then a plan with growth and one investment. */
function smallData(): FinplanData {
  return parseData({
    schemaVersion: 1,
    revision: 0,
    updatedAt: '2026-12-01T00:00:00.000Z',
    settings: { horizon: '2030-12' },
    assets: [
      { id: 'cash', name: 'Cash', kind: 'cash' },
      { id: 'funds', name: 'Funds', kind: 'investment' },
    ],
    categories: [
      { id: 'salary', name: 'Salary', kind: 'income' },
      { id: 'food', name: 'Food', kind: 'expense', group: 'needs' },
      { id: 'saving', name: 'Saving', kind: 'investment', assetId: 'funds' },
    ],
    months: [
      { month: '2026-10', closed: true, amounts: { salary: 2000, food: 700, saving: 100 }, balances: { cash: 5000, funds: 1000 } },
      { month: '2026-11', closed: true, amounts: { salary: 2000, food: 900, saving: 100 }, balances: { cash: 5900, funds: 1150 } },
    ],
    scenarios: [{
      id: 'base',
      name: 'Base',
      rules: [
        { id: 'r1', categoryId: 'salary', from: '2026-12', monthlyAmount: 2000, annualGrowth: 0.1 },
        { id: 'r2', categoryId: 'food', from: '2026-12', monthlyAmount: 800, annualGrowth: 0.05 },
        { id: 'r3', categoryId: 'saving', from: '2026-12', monthlyAmount: 100 },
      ],
      events: [],
      assetGrowth: [{ id: 'g1', assetId: 'funds', from: '2026-12', annualRate: 0.12, compounding: 'yearly' }],
    }],
  });
}

const at = <T extends { month: string }>(results: T[], month: string): T => {
  const result = results.find((r) => r.month === month);
  if (!result) throw new Error(`No result for ${month}`);
  return result;
};

describe('plan kept at close', () => {
  const december = { amounts: { salary: 2000, food: 950, saving: 100 }, balances: { cash: 6850 } };

  it('stores the budget of the month and does not follow later rule changes', () => {
    const closed = closeMonth(smallData(), '2026-12', december);
    expect(closed.months.at(-1)!.planned).toEqual({ salary: 2000, food: 800, saving: 100 });
    closed.scenarios[0]!.rules[1]!.monthlyAmount = 1200;
    const result = at(project(closed, 'base'), '2026-12');
    expect(result.planned!.food).toBe(800);
    expect(result.amounts.food).toBe(950);
  });

  it('gives no plan for months closed without one, and the budget for future months', () => {
    const results = project(smallData(), 'base');
    expect(at(results, '2026-11').planned).toBeNull();
    expect(at(results, '2027-03').planned).toEqual(at(results, '2027-03').budget);
  });

  it('drops the kept plan when the month is reopened', () => {
    const reopened = reopenLastMonth(closeMonth(smallData(), '2026-12', december));
    expect(reopened.months.at(-1)!.planned).toBeUndefined();
  });

  it('refuses a kept plan for a category that does not exist', () => {
    const raw = structuredClone(smallData()) as FinplanData;
    raw.months[1]!.planned = { nothing: 10 };
    expect(() => parseData(raw)).toThrow(/Unknown category/);
  });
});

describe('investment gains', () => {
  it('separates what the investment gained from the money put in', () => {
    const results = project(smallData(), 'base');
    expect(at(results, '2026-10').investmentGains).toBeNull();
    expect(at(results, '2026-11').investmentGains).toBeCloseTo(50, 9);
    expect(at(results, '2026-12').investmentGains).toBeCloseTo((1150 + 100) * 0.12, 9);
    expect(at(results, '2027-01').investmentGains).toBeCloseTo(0, 9);
  });
});

describe('real terms', () => {
  it('leaves the past alone and discounts the future by inflation', () => {
    expect(realFactor('2026-11', '2026-11', 0.02)).toBe(1);
    expect(realFactor('2025-01', '2026-11', 0.02)).toBe(1);
    expect(realFactor('2027-11', '2026-11', 0.02)).toBeCloseTo(1 / 1.02, 12);
    const nominal = project(smallData(), 'base');
    const real = inRealTerms(nominal, '2026-11', 0.02);
    expect(at(real, '2026-11')).toBe(at(nominal, '2026-11'));
    expect(at(real, '2028-11').netWorth).toBeCloseTo(at(nominal, '2028-11').netWorth / 1.02 ** 2, 6);
    expect(at(real, '2028-11').amounts.food).toBeCloseTo(at(nominal, '2028-11').amounts.food! / 1.02 ** 2, 9);
    expect(at(real, '2028-11').savingsRate).toBe(at(nominal, '2028-11').savingsRate);
  });

  it('uses the inflation of each year that has its own', () => {
    const byYear = { '2027': 0.05 };
    expect(realFactor('2026-12', '2026-11', 0.02, byYear)).toBeCloseTo(1.02 ** (-1 / 12), 12);
    expect(realFactor('2027-12', '2026-11', 0.02, byYear)).toBeCloseTo(1.02 ** (-1 / 12) / 1.05, 12);
    expect(realFactor('2028-12', '2026-11', 0.02, byYear)).toBeCloseTo(1.02 ** (-13 / 12) / 1.05, 12);
    const nominal = project(smallData(), 'base');
    const real = inRealTerms(nominal, '2026-11', 0.02, byYear);
    expect(at(real, '2027-12').netWorth).toBeCloseTo(at(nominal, '2027-12').netWorth * realFactor('2027-12', '2026-11', 0.02, byYear), 6);
  });
});

describe('months waiting to be closed', () => {
  it('lists the months that ended and are still open', () => {
    expect(monthsWaiting(smallData(), '2026-12')).toEqual([]);
    expect(monthsWaiting(smallData(), '2027-02')).toEqual(['2026-12', '2027-01']);
    expect(monthsWaiting({ ...smallData(), months: [] }, '2027-02')).toEqual([]);
  });
});

describe('variants', () => {
  it('changes nothing without an adjustment and never rewrites closed months', () => {
    const data = smallData();
    const base = project(data, 'base');
    expect(projectVariant(data, 'base', '2026-12', {})).toEqual(base);
    const shifted = projectVariant(data, 'base', '2026-12', { returns: 0.02, expenseGrowth: 0.01, incomeGrowth: 0.01 });
    expect(at(shifted, '2026-11')).toEqual(at(base, '2026-11'));
    expect(data.scenarios).toHaveLength(1);
  });

  it('shifts the return of the investments from the start month on', () => {
    const shifted = projectVariant(smallData(), 'base', '2026-12', { returns: 0.02 });
    expect(at(shifted, '2026-12').balances.funds).toBeCloseTo((1150 + 100) * 1.14, 9);
  });

  it('shifts the growth of expenses or of income only', () => {
    const data = smallData();
    const dearer = projectVariant(data, 'base', '2026-12', { expenseGrowth: 0.01 });
    expect(at(dearer, '2027-01').amounts.food).toBeCloseTo(800 * 1.06, 9);
    expect(at(dearer, '2027-01').amounts.salary).toBeCloseTo(2200, 9);
    const richer = projectVariant(data, 'base', '2026-12', { incomeGrowth: 0.01 });
    expect(at(richer, '2027-01').amounts.salary).toBeCloseTo(2000 * 1.11, 9);
    expect(at(richer, '2027-01').amounts.food).toBeCloseTo(840, 9);
  });

  it('keeps a later change of rate, moved by the same amount', () => {
    const data = smallData();
    data.scenarios[0]!.rules.push({ id: 'r4', categoryId: 'food', from: '2028-01', annualGrowth: 0.1 });
    const dearer = projectVariant(data, 'base', '2026-12', { expenseGrowth: 0.01 });
    expect(at(dearer, '2028-01').amounts.food).toBeCloseTo(800 * 1.06 * 1.11, 9);
  });

  it('adds a fixed amount to a category every month', () => {
    const data = smallData();
    const base = project(data, 'base');
    const more = projectVariant(data, 'base', '2026-12', { extra: [{ categoryId: 'food', amount: -100 }] });
    expect(at(more, '2027-05').amounts.food).toBeCloseTo(at(base, '2027-05').amounts.food! - 100, 9);
    expect(at(more, '2027-05').balances.cash).toBeCloseTo(at(base, '2027-05').balances.cash! + 600, 6);
  });
});

describe('real return of investments', () => {
  it('works out the gain between recorded balances, apart from contributions', () => {
    const data = smallData();
    const [funds] = assetReturns(data, project(data, 'base'));
    expect(funds).toMatchObject({ assetId: 'funds', year: 2026, from: '2026-10', to: '2026-11', months: 1, contributions: 100 });
    expect(funds!.gain).toBeCloseTo(50, 9);
    expect(funds!.rate).toBeCloseTo(50 / (1000 + 100 * 0.5), 9);
  });

  it('starts each year from the last balance of the year before', () => {
    const data = exampleData();
    const pension = assetReturns(data, project(data, 'base')).filter((r) => r.assetId === 'pension');
    expect(pension.map((r) => [r.year, r.from, r.to])).toEqual([[2025, '2025-01', '2025-12'], [2026, '2025-12', '2026-06']]);
    expect(pension[1]!.gain).toBeCloseTo(0, 6);
  });

  it('annualises the return since the first balance and reads the assumed one', () => {
    const data = smallData();
    const overall = annualisedReturn(data, project(data, 'base'), 'funds');
    expect(overall!.months).toBe(1);
    expect(overall!.rate).toBeCloseTo((1 + 50 / 1050) ** 12 - 1, 9);
    expect(annualisedReturn(data, project(data, 'base'), 'nothing')).toBeNull();
    expect(assumedReturn(data, 'base', 'funds', '2027-01')).toBe(0.12);
    expect(assumedReturn(data, 'base', 'funds', '2026-11')).toBeNull();
  });

  it('does not count the months before any money was invested', () => {
    const withEmptyMonths = (months: string[]): FinplanData => {
      const data = smallData();
      const empty = months.map((month) => ({ month, closed: true, amounts: { salary: 2000, food: 700 }, balances: { cash: 5000, funds: 0 } }));
      return parseData({ ...data, months: [...empty, ...data.months] });
    };
    const one = withEmptyMonths(['2026-09']);
    const three = withEmptyMonths(['2026-07', '2026-08', '2026-09']);
    const short = annualisedReturn(one, project(one, 'base'), 'funds')!;
    const long = annualisedReturn(three, project(three, 'base'), 'funds')!;
    expect(short.months).toBe(2);
    expect(long).toEqual(short);
  });
});

describe('year review', () => {
  it('explains the change in net worth by savings, gains and what is not explained', () => {
    const data = exampleData();
    const review = yearReview(data, project(data, 'base'), 2026)!;
    expect(review.months).toHaveLength(6);
    expect(review.comparable).toBe(true);
    expect(review.plannedMonths).toBe(6);
    expect(review.saved + review.investmentGains + review.unexplained).toBeCloseTo(review.netWorthChange, 6);
    expect(review.unexplained).toBeLessThan(0);
  });

  it('compares each category with the same months of the year before and with the plan', () => {
    const data = exampleData();
    const results = project(data, 'base');
    const review = yearReview(data, results, 2026)!;
    const rent = review.categories.find((c) => c.categoryId === 'rent')!;
    expect(rent).toMatchObject({ actual: 5700, previous: 5700, planned: 5700, actualInPlannedMonths: 5700 });
    const insurance = review.categories.find((c) => c.categoryId === 'insurance')!;
    expect(insurance.actual - insurance.planned!).toBe(20);
  });

  it('has no earlier year to compare the first one with, and nothing for a year without closed months', () => {
    const data = exampleData();
    const results = project(data, 'base');
    const first = yearReview(data, results, 2025)!;
    expect(first.comparable).toBe(false);
    expect(first.previous).toBeNull();
    expect(first.saved + first.investmentGains + first.unexplained).toBeCloseTo(first.netWorthChange, 6);
    expect(yearReview(data, results, 2030)).toBeNull();
  });
});

describe('goals', () => {
  it('measures progress and finds the month the projection gets there', () => {
    const data = smallData();
    const results = project(data, 'base');
    const status = goalStatus(data, { id: 'g', name: 'Goal', kind: 'netWorth', amount: 14100, by: '2027-06' }, results);
    expect(status.current).toBe(7050);
    expect(status.progress).toBeCloseTo(0.5, 9);
    expect(status.reachedMonth).toBe(results.find((r) => r.netWorth >= 14100)!.month);
    expect(status.onTime).toBe(status.reachedMonth! <= '2027-06');
  });

  it('says so when the goal is already reached or out of reach', () => {
    const data = smallData();
    const results = project(data, 'base');
    const done = goalStatus(data, { id: 'g', name: 'Goal', kind: 'asset', assetId: 'funds', amount: 1000 }, results);
    expect(done).toMatchObject({ progress: 1, reachedMonth: '2026-11', onTime: null });
    const never = goalStatus(data, { id: 'g', name: 'Goal', kind: 'netWorth', amount: 1e12, by: '2027-01' }, results);
    expect(never).toMatchObject({ reachedMonth: null, onTime: false });
  });

  it('sizes an emergency goal from average spending', () => {
    const data = smallData();
    const status = goalStatus(data, { id: 'g', name: 'Goal', kind: 'emergency', months: 6 }, project(data, 'base'));
    expect(status.target).toBe(4800);
    expect(status.current).toBe(5900);
    expect(status.progress).toBe(1);
  });

  it('validates goals with the rest of the file', () => {
    const data = smallData();
    expect(() => parseData({ ...data, goals: [{ id: 'g', name: 'Goal', kind: 'asset', assetId: 'nothing', amount: 10 }] })).toThrow(/needs an asset/);
    expect(() => parseData({ ...data, goals: [{ id: 'g', name: 'Goal', kind: 'emergency' }] })).toThrow(/number of months/);
    expect(() => parseData({ ...data, goals: [{ id: 'g', name: 'Goal', kind: 'netWorth' }] })).toThrow(/needs an amount/);
    expect(parseData(exampleData()).goals).toHaveLength(3);
  });
});
