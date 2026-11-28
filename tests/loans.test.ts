import { describe, expect, it } from 'vitest';
import { plannedRepayments, project, worthWithHome } from '../src/domain/engine';
import { annuity, loanSchedule, loanTotals } from '../src/domain/loans';
import { parseData, type FinplanData, type Loan, type Repayment } from '../src/domain/schema';

/** 120 000 owed at the end of January 2026 at 3% a year, repaid in 120 instalments until January 2036. */
const LOAN: Loan = {
  id: 'home', name: 'Home loan', from: '2026-01', amount: 120000, end: '2036-01',
  rates: [{ from: '2026-01', annualRate: 0.03, earlyRepaymentFee: 0.005 }],
  categoryId: 'housing', propertyValue: 200000,
};
const INSTALMENT = annuity(120000, 0.03 / 12, 120);

function household(loan: Loan = LOAN, repayments: Repayment[] = [], debts?: Record<string, number>): FinplanData {
  return parseData({
    schemaVersion: 1,
    revision: 0,
    updatedAt: '2026-02-01T00:00:00.000Z',
    settings: { horizon: '2030-12' },
    assets: [{ id: 'cash', name: 'Cash', kind: 'cash' }],
    categories: [
      { id: 'salary', name: 'Salary', kind: 'income' },
      { id: 'housing', name: 'Housing', kind: 'expense', group: 'needs' },
    ],
    months: [
      { month: '2026-01', closed: true, amounts: { salary: 3000 }, balances: { cash: 10000 } },
      ...(debts ? [{ month: '2026-02', closed: true, amounts: { salary: 3000, housing: 1200 }, balances: { cash: 11800 }, debts }] : []),
    ],
    scenarios: [
      {
        id: 'base', name: 'Base', events: [], assetGrowth: [], repayments,
        rules: [
          { id: 'r1', categoryId: 'salary', from: '2026-02', monthlyAmount: 3000 },
          { id: 'r2', categoryId: 'housing', from: '2026-02', monthlyAmount: 50 },
        ],
      },
      { id: 'faster', name: 'Faster', parentId: 'base', rules: [], events: [], assetGrowth: [], repayments: [{ id: 'p1', loanId: 'home', amount: 10000, recurrence: 'once', from: '2027-01', effect: 'term' }] },
    ],
    loans: [loan],
  });
}

describe('loan schedule', () => {
  it('repays the debt in constant instalments until the last month', () => {
    const rows = loanSchedule(household(), LOAN, []);
    expect(INSTALMENT).toBeCloseTo(1158.73, 2);
    expect(rows[0]).toMatchObject({ month: '2026-01', balance: 120000, interest: 0, capital: 0 });
    expect(rows[1]!.interest).toBeCloseTo(300);
    expect(rows[1]!.capital).toBeCloseTo(INSTALMENT - 300);
    expect(rows.at(-1)).toMatchObject({ month: '2036-01', balance: 0 });
    expect(rows.every((row, index) => index === 0 || Math.abs(row.interest + row.capital - INSTALMENT) < 0.01)).toBe(true);
    const totals = loanTotals(rows, '2026-02');
    expect(totals.paidOff).toBe('2036-01');
    expect(totals.capital).toBeCloseTo(120000);
    expect(totals.instalment).toBeCloseTo(INSTALMENT);
  });

  it('works the instalment out again when the rate changes', () => {
    const loan: Loan = { ...LOAN, rates: [...LOAN.rates, { from: '2028-02', annualRate: 0.045 }] };
    const rows = loanSchedule(household(loan), loan, []);
    const before = rows.find((row) => row.month === '2028-01')!;
    const after = rows.find((row) => row.month === '2028-02')!;
    expect(after.interest).toBeCloseTo(before.balance * 0.045 / 12);
    expect(after.interest + after.capital).toBeCloseTo(annuity(before.balance, 0.045 / 12, 96));
    expect(rows.at(-1)).toMatchObject({ month: '2036-01', balance: 0 });
  });

  it('starts again from a debt recorded in a closed month', () => {
    const rows = loanSchedule(household(LOAN, [], { home: 118000 }), LOAN, []);
    expect(rows[1]).toMatchObject({ month: '2026-02', balance: 118000, capital: 2000 });
    expect(rows[2]!.interest).toBeCloseTo(118000 * 0.0025);
    expect(rows[2]!.interest + rows[2]!.capital).toBeCloseTo(annuity(118000, 0.0025, 119));
  });

  it('lowers the instalment or shortens the term after an early repayment', () => {
    const once = (effect: Repayment['effect']): Repayment[] => [{ id: 'p', loanId: 'home', amount: 10000, recurrence: 'once', from: '2027-01', effect }];
    const lower = loanSchedule(household(), LOAN, once('payment'));
    const shorter = loanSchedule(household(), LOAN, once('term'));
    const plain = loanTotals(loanSchedule(household(), LOAN, []), '2026-02');

    expect(lower.find((row) => row.month === '2027-01')).toMatchObject({ extra: 10000, fee: 50 });
    const next = lower.find((row) => row.month === '2027-02')!;
    expect(next.interest + next.capital).toBeLessThan(INSTALMENT - 80);
    expect(loanTotals(lower, '2026-02').paidOff).toBe('2036-01');

    const kept = shorter.find((row) => row.month === '2027-02')!;
    expect(kept.interest + kept.capital).toBeCloseTo(INSTALMENT);
    expect(loanTotals(shorter, '2026-02').paidOff! < '2035-06').toBe(true);
    expect(loanTotals(shorter, '2026-02').interest).toBeLessThan(loanTotals(lower, '2026-02').interest);
    expect(loanTotals(lower, '2026-02').interest).toBeLessThan(plain.interest);
  });

  it('repays every month until the debt is gone', () => {
    const rows = loanSchedule(household(), LOAN, [{ id: 'p', loanId: 'home', amount: 500, recurrence: 'monthly', from: '2026-02', effect: 'term' }]);
    const totals = loanTotals(rows, '2026-02');
    expect(totals.paidOff! < '2033-01').toBe(true);
    expect(totals.capital + totals.extra).toBeCloseTo(120000);
    expect(rows.at(-1)!.balance).toBe(0);
  });
});

describe('loans in the projection', () => {
  it('adds the instalment to the budget of its category and keeps the debt apart from net worth', () => {
    const results = project(household(), 'base');
    const first = results.find((r) => r.month === '2026-01')!;
    const second = results.find((r) => r.month === '2026-02')!;
    expect(first).toMatchObject({ debt: 120000, property: 200000, netWorth: 10000 });
    expect(worthWithHome(first)).toBe(90000);
    expect(second.budget.housing).toBeCloseTo(50 + INSTALMENT);
    expect(second.expenses).toBeCloseTo(50 + INSTALMENT);
    expect(second.debt).toBeCloseTo(120000 - (INSTALMENT - 300));
    expect(second.debts.home!.interest).toBeCloseTo(300);
  });

  it('values the home again from a month on and leaves earlier months alone', () => {
    const loan: Loan = { ...LOAN, propertyValues: [{ from: '2028-03', value: 230000 }, { from: '2027-06', value: 210000 }] };
    const results = project(household(loan), 'base');
    const at = (month: string) => results.find((r) => r.month === month)!.property;
    expect(at('2027-05')).toBe(200000);
    expect(at('2027-06')).toBe(210000);
    expect(at('2028-02')).toBe(210000);
    expect(at('2030-12')).toBe(230000);
    expect(() => household({ ...LOAN, propertyValues: [{ from: '2027-06', value: 1 }, { from: '2027-06', value: 2 }] })).toThrow(/More than one home value/);
  });

  it('lets a valuation gain the contracted interest and rise with inflation', () => {
    const loan: Loan = { ...LOAN, propertyValues: [{ from: '2027-01', value: 210000, addsInterest: true, growsWithInflation: true }] };
    const data = household(loan, [{ id: 'p', loanId: 'home', amount: 20000, recurrence: 'once', from: '2027-06', effect: 'term' }]);
    data.settings.inflation = 0.02;
    data.settings.inflationByYear = { '2028': 0.03 };
    const contracted = loanSchedule(data, loan, [], true);
    const interest = contracted.filter((row) => row.month > '2027-01' && row.month <= '2028-12').reduce((total, row) => total + row.interest, 0);
    const results = project(data, 'base');
    expect(results.find((r) => r.month === '2026-12')!.property).toBe(200000);
    expect(results.find((r) => r.month === '2027-01')!.property).toBe(210000);
    // The early repayment lowers the interest paid, not the interest the home gains.
    expect(results.find((r) => r.month === '2028-12')!.property).toBeCloseTo((210000 + interest) * Math.pow(1.02, 11 / 12) * 1.03);
  });

  it('repays each year the cash above an amount that rises with inflation', () => {
    const data = household();
    data.settings.inflation = 0.02;
    data.scenarios[0]!.sweeps = [{ id: 's', loanId: 'home', monthOfYear: 12, keep: 12000, keepInMoneyOf: '2026-12', from: '2027-01', until: '2028-12', effect: 'payment' }];
    const planned = plannedRepayments(data, 'base');
    expect(planned.map((r) => r.from)).toEqual(['2027-12', '2028-12']);
    const results = project(data, 'base');
    const first = results.find((r) => r.month === '2027-12')!;
    const fee = first.debts.home!.fee;
    expect(first.balances.cash).toBeCloseTo(12000 * 1.02);
    expect(first.debts.home!.extra).toBeCloseTo(planned[0]!.amount);
    expect(fee).toBeCloseTo(planned[0]!.amount * 0.005);
    expect(results.find((r) => r.month === '2028-12')!.balances.cash).toBeCloseTo(12000 * 1.02 * 1.02);
    expect(results.find((r) => r.month === '2029-12')!.debts.home!.extra).toBe(0);
    expect(() => household(LOAN, []).scenarios && parseData({ ...data, scenarios: [{ ...data.scenarios[0]!, sweeps: [{ ...data.scenarios[0]!.sweeps![0]!, loanId: 'other' }] }, data.scenarios[1]!] })).toThrow(/Unknown loan/);
  });

  it('takes an early repayment of a scenario out of the account', () => {
    const data = household();
    const base = project(data, 'base').find((r) => r.month === '2027-01')!;
    const faster = project(data, 'faster').find((r) => r.month === '2027-01')!;
    expect(faster.debt).toBeCloseTo(base.debt - 10000);
    expect(faster.balances.cash).toBeCloseTo(base.balances.cash! - 10000 - 50);
    expect(worthWithHome(faster)).toBeCloseTo(worthWithHome(base) - 50);
  });
});

describe('loan checks', () => {
  it('rejects a loan paid from a category that is not an expense, and a repayment of an unknown loan', () => {
    expect(() => household({ ...LOAN, categoryId: 'salary' })).toThrow(/expense category/);
    expect(() => household(LOAN, [{ id: 'p', loanId: 'other', amount: 100, recurrence: 'once', from: '2027-01', effect: 'term' }])).toThrow(/Unknown loan/);
    expect(() => household({ ...LOAN, end: '2025-12' })).toThrow(/end after/);
  });
});
