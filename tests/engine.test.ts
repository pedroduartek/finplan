import { describe, expect, it } from 'vitest';
import { effectiveScenario, nextMonthToClose, project, summarizeYears } from '../src/domain/engine';
import { exampleData } from '../src/domain/example';
import { parseData, type FinplanData } from '../src/domain/schema';

/** One salary, one expense, one investment; two closed months ending in November 2026. */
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
      { id: 'bonus', name: 'Bonus', kind: 'income' },
      { id: 'food', name: 'Food', kind: 'expense', group: 'needs' },
      { id: 'saving', name: 'Saving', kind: 'investment', assetId: 'funds' },
    ],
    months: [
      { month: '2026-10', closed: true, amounts: { salary: 2000, food: 700, saving: 100 }, balances: { cash: 5000, funds: 1000 } },
      { month: '2026-11', closed: true, amounts: { salary: 2000, food: 900, saving: 100 }, balances: { cash: 5900, funds: 1100 } },
    ],
    scenarios: [{
      id: 'base',
      name: 'Base',
      rules: [
        { id: 'r1', categoryId: 'salary', from: '2026-12', monthlyAmount: 2000, annualGrowth: 0.1 },
        { id: 'r2', categoryId: 'food', from: '2026-12', monthlyAmount: 800, annualGrowth: 0.05 },
        { id: 'r3', categoryId: 'saving', from: '2026-12', monthlyAmount: 100 },
      ],
      events: [
        { id: 'e1', name: 'Extra salary', categoryId: 'bonus', amount: 500, basedOnCategoryId: 'salary', recurrence: 'yearly', from: '2027-01', monthsOfYear: [6] },
        { id: 'e2', name: 'One gift', categoryId: 'bonus', amount: 300, recurrence: 'once', from: '2027-02' },
      ],
      assetGrowth: [{ id: 'g1', assetId: 'funds', from: '2026-12', annualRate: 0.12, compounding: 'yearly' }],
    }],
  });
}

const at = (data: FinplanData, month: string, scenarioId = 'base') => {
  const result = project(data, scenarioId).find((r) => r.month === month);
  if (!result) throw new Error(`No result for ${month}`);
  return result;
};

describe('project', () => {
  it('uses real values in closed months and the plan afterwards', () => {
    const data = smallData();
    expect(at(data, '2026-11').status).toBe('closed');
    expect(at(data, '2026-11').amounts.food).toBe(900);
    expect(at(data, '2026-11').budget.food).toBe(0);
    expect(at(data, '2026-12').status).toBe('forecast');
    expect(at(data, '2026-12').amounts.food).toBe(800);
    expect(project(data, 'base').at(-1)!.month).toBe('2030-12');
  });

  it('grows a monthly amount every January, and only from the second year of an amount', () => {
    const data = smallData();
    expect(at(data, '2026-12').amounts.salary).toBe(2000);
    expect(at(data, '2027-01').amounts.salary).toBeCloseTo(2200, 9);
    expect(at(data, '2027-12').amounts.salary).toBeCloseTo(2200, 9);
    expect(at(data, '2028-01').amounts.salary).toBeCloseTo(2420, 9);
  });

  it('grows a category paid the month after in February, when the January pay first lands', () => {
    const data = smallData();
    data.categories[0] = { ...data.categories[0]!, paidMonthAfter: true };
    expect(at(data, '2027-01').amounts.salary).toBe(2000);
    expect(at(data, '2027-02').amounts.salary).toBeCloseTo(2200, 9);
    expect(at(data, '2028-01').amounts.salary).toBeCloseTo(2200, 9);
    expect(at(data, '2028-02').amounts.salary).toBeCloseTo(2420, 9);
    expect(at(data, '2027-01').amounts.food).toBeCloseTo(840, 9);
  });

  it('grows with the inflation of each year when a rule says so', () => {
    const data = smallData();
    data.settings = { ...data.settings, inflation: 0.02, inflationByYear: { '2027': 0.03 } };
    data.scenarios[0]!.rules[1] = { id: 'r2', categoryId: 'food', from: '2026-12', monthlyAmount: 800, growsWithInflation: true };
    data.scenarios[0]!.rules.push({ id: 'r4', categoryId: 'food', from: '2029-01', annualGrowth: 0.01 });
    data.scenarios[0]!.rules.push({ id: 'r5', categoryId: 'food', from: '2030-01', annualGrowth: 0.1, growsWithInflation: false });
    expect(at(data, '2027-01').amounts.food).toBeCloseTo(800 * 1.03, 9);
    expect(at(data, '2028-01').amounts.food).toBeCloseTo(800 * 1.03 * 1.02, 9);
    // A later rate without a word on inflation is added to it.
    expect(at(data, '2029-01').amounts.food).toBeCloseTo(800 * 1.03 * 1.02 * 1.03, 9);
    expect(at(data, '2030-01').amounts.food).toBeCloseTo(800 * 1.03 * 1.02 * 1.03 * 1.1, 9);
    expect(at(data, '2027-01').amounts.salary).toBeCloseTo(2200, 9);
  });

  it('does not change earlier months when the growth rate changes later', () => {
    const data = smallData();
    const before = project(data, 'base');
    data.scenarios[0]!.rules.push({ id: 'r4', categoryId: 'food', from: '2029-01', annualGrowth: 0.2 });
    const after = project(data, 'base');
    const until2028 = (r: { month: string }) => r.month <= '2028-12';
    expect(after.filter(until2028)).toEqual(before.filter(until2028));
    const food2028 = at(data, '2028-12').amounts.food!;
    expect(at(data, '2029-01').amounts.food).toBeCloseTo(food2028 * 1.2, 9);
    expect(at(data, '2030-01').amounts.food).toBeCloseTo(food2028 * 1.2 * 1.2, 9);
  });

  it('resets the amount when a later rule sets one, without growing it that month', () => {
    const data = smallData();
    data.scenarios[0]!.rules.push({ id: 'r4', categoryId: 'food', from: '2028-01', monthlyAmount: 1000 });
    expect(at(data, '2028-01').amounts.food).toBe(1000);
    expect(at(data, '2029-01').amounts.food).toBeCloseTo(1050, 9);
  });

  it('adds events in their months, on top of the category they are based on', () => {
    const data = smallData();
    expect(at(data, '2027-02').amounts.bonus).toBe(300);
    expect(at(data, '2027-03').amounts.bonus).toBe(0);
    expect(at(data, '2027-06').amounts.bonus).toBeCloseTo(2200 + 500, 9);
    expect(at(data, '2028-06').amounts.bonus).toBeCloseTo(2420 + 500, 9);
  });

  it('stops a yearly event after its last month', () => {
    const data = smallData();
    data.scenarios[0]!.events[0]!.until = '2027-12';
    expect(at(data, '2027-06').amounts.bonus).toBeGreaterThan(0);
    expect(at(data, '2028-06').amounts.bonus).toBe(0);
  });

  it('carries cash forward with what remains each month', () => {
    const data = smallData();
    const december = at(data, '2026-12');
    expect(december.remaining).toBe(2000 - 800 - 100);
    expect(december.balances.cash).toBe(5900 + 1100);
    expect(december.plannedCash).toBe(7000);
    expect(december.deviation).toBeNull();
  });

  it('reports the unexplained difference of a closed month', () => {
    const november = at(smallData(), '2026-11');
    expect(november.plannedCash).toBe(5000 + 2000 - 900 - 100);
    expect(november.deviation).toBe(5900 - 6000);
  });

  it('grows an investment once a year in December, contribution included', () => {
    const data = smallData();
    expect(at(data, '2026-12').balances.funds).toBeCloseTo((1100 + 100) * 1.12, 9);
    expect(at(data, '2027-01').balances.funds).toBeCloseTo(1344 + 100, 9);
  });

  it('compounds monthly to the same annual rate', () => {
    const data = smallData();
    data.scenarios[0]!.assetGrowth[0]!.compounding = 'monthly';
    data.scenarios[0]!.rules = data.scenarios[0]!.rules.filter((r) => r.categoryId !== 'saving');
    const start = at(data, '2026-11').balances.funds!;
    expect(at(data, '2027-11').balances.funds).toBeCloseTo(start * 1.12, 6);
  });

  it('lets a manual forecast replace the plan for the categories it names', () => {
    const data = smallData();
    data.months.push({ month: '2027-03', closed: false, amounts: { food: 1500 } });
    const march = at(data, '2027-03');
    expect(march.amounts.food).toBe(1500);
    expect(march.amounts.salary).toBeCloseTo(2200, 9);
    expect(march.budget.food).toBeCloseTo(840, 9);
    expect(at(data, '2027-04').amounts.food).toBeCloseTo(840, 9);
  });

  it('simulates an investment balance that a closed month does not give', () => {
    const data = smallData();
    delete data.months[1]!.balances!.funds;
    expect(at(data, '2026-11').balances.funds).toBe(1000 + 100);
  });

  it('gives savings rate as what was kept or invested over income', () => {
    const december = at(smallData(), '2026-12');
    expect(december.savingsRate).toBeCloseTo((1100 + 100) / 2000, 9);
    expect(december.netWorth).toBeCloseTo(7000 + 1344, 9);
  });

  it('returns nothing when there is no record and no plan', () => {
    const data = smallData();
    data.months = [];
    data.scenarios[0]!.rules = [];
    data.scenarios[0]!.events = [];
    expect(project(data, 'base')).toEqual([]);
  });
});

describe('scenarios', () => {
  const withChild = (): FinplanData => {
    const data = smallData();
    data.scenarios.push({
      id: 'crisis',
      name: 'Crisis',
      parentId: 'base',
      rules: [
        { id: 'c1', categoryId: 'food', from: '2028-01', annualGrowth: 0.5 },
        { id: 'c2', categoryId: 'salary', from: '2026-12', monthlyAmount: 1500, annualGrowth: 0 },
      ],
      events: [{ id: 'c3', name: 'Repair', categoryId: 'food', amount: 4000, recurrence: 'once', from: '2027-05' }],
      assetGrowth: [{ id: 'c4', assetId: 'funds', from: '2026-12', annualRate: 0, compounding: 'yearly' }],
      disabledEventIds: ['e2'],
    });
    return parseData(data);
  };

  it('merges a scenario with its parent', () => {
    const merged = effectiveScenario(withChild(), 'crisis');
    expect(merged.rules.map((r) => r.id).sort()).toEqual(['c1', 'c2', 'r2', 'r3']);
    expect(merged.events.map((e) => e.id).sort()).toEqual(['c3', 'e1']);
    expect(merged.assetGrowth.map((g) => g.id)).toEqual(['c4']);
  });

  it('projects the child differently and leaves the parent untouched', () => {
    const data = withChild();
    expect(at(data, '2027-01', 'crisis').amounts.salary).toBe(1500);
    expect(at(data, '2027-01', 'base').amounts.salary).toBeCloseTo(2200, 9);
    expect(at(data, '2027-02', 'crisis').amounts.bonus).toBe(0);
    expect(at(data, '2027-05', 'crisis').amounts.food).toBeCloseTo(840 + 4000, 9);
    expect(at(data, '2028-01', 'crisis').amounts.food).toBeCloseTo(840 * 1.5, 9);
    expect(at(data, '2026-12', 'crisis').balances.funds).toBe(1200);
    expect(project(data, 'base')).toEqual(project(smallData(), 'base'));
  });

  it('gives the same closed months in every scenario', () => {
    const data = withChild();
    expect(at(data, '2026-11', 'crisis')).toEqual(at(data, '2026-11', 'base'));
  });
});

describe('summaries', () => {
  it('adds months into years and keeps the last balances', () => {
    const data = smallData();
    const results = project(data, 'base');
    const years = summarizeYears(results);
    expect(years.map((y) => y.year)).toEqual([2026, 2027, 2028, 2029, 2030]);
    const first = years[0]!;
    expect(first.months).toBe(3);
    expect(first.closedMonths).toBe(2);
    expect(first.income).toBe(6000);
    expect(first.netWorth).toBe(at(data, '2026-12').netWorth);
    const year2027 = years[1]!;
    expect(year2027.income).toBeCloseTo(2200 * 12 + 300 + 2700, 6);
    expect(year2027.savingsRate).toBeCloseTo((year2027.remaining + year2027.invested) / year2027.income, 9);
  });

  it('knows which month to close next', () => {
    expect(nextMonthToClose(smallData())).toBe('2026-12');
  });
});

describe('example data', () => {
  it('is valid and projects to the horizon in both scenarios', () => {
    const data = parseData(exampleData());
    for (const scenario of data.scenarios) {
      const results = project(data, scenario.id);
      expect(results[0]!.month).toBe('2025-01');
      expect(results.at(-1)!.month).toBe('2041-12');
      expect(results.every((r) => Number.isFinite(r.netWorth))).toBe(true);
    }
    const base = project(data, 'base').at(-1)!;
    const high = project(data, 'high-prices').at(-1)!;
    expect(high.netWorth).toBeLessThan(base.netWorth);
  });
});
