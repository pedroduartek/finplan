import { priceFactor } from './inflation';
import { addMonths, monthIndex, type Month } from './month';
import type { FinplanData, Loan, LoanRate, Repayment } from './schema';

export interface DebtResult {
  /** What is still owed at the end of the month. */
  balance: number;
  interest: number;
  /** Capital repaid by the instalment. */
  capital: number;
  /** Capital repaid ahead of schedule. */
  extra: number;
  /** What the bank charges for the capital repaid ahead of schedule. */
  fee: number;
  /** The yearly rate applied in the month. */
  rate: number;
}

export interface DebtRow extends DebtResult {
  month: Month;
}

/** The constant instalment that repays a balance in a number of months. */
export const annuity = (balance: number, monthlyRate: number, months: number): number => {
  if (months <= 1) return balance * (1 + monthlyRate);
  if (monthlyRate === 0) return balance / months;
  return (balance * monthlyRate) / (1 - Math.pow(1 + monthlyRate, -months));
};

/** How many instalments of an amount repay a balance. Null when the amount does not even cover the interest. */
const instalmentsFor = (balance: number, monthlyRate: number, payment: number): number | null => {
  if (payment <= balance * monthlyRate) return null;
  if (monthlyRate === 0) return balance / payment;
  return -Math.log(1 - (balance * monthlyRate) / payment) / Math.log(1 + monthlyRate);
};

/** The rate in force in a month: the latest one that has started, or the first one before any has. */
export function loanRateAt(loan: Loan, month: Month): LoanRate {
  const sorted = loan.rates.slice().sort((a, b) => (a.from < b.from ? -1 : 1));
  return sorted.filter((r) => r.from <= month).at(-1) ?? sorted[0]!;
}

/**
 * What the home is worth month by month: the latest valuation that has started, or the value given with the loan.
 * A valuation can gain the contracted interest of the loan and rise with inflation from its month on.
 */
export function homeValuer(data: FinplanData, loan: Loan): (month: Month) => number | undefined {
  const valuations = (loan.propertyValues ?? []).slice().sort((a, b) => (a.from < b.from ? -1 : 1));
  let paid: Map<Month, number> | undefined;
  let total = 0;
  const interestUntil = (month: Month): number => {
    if (!paid) {
      paid = new Map();
      for (const row of loanSchedule(data, loan, [], true)) paid.set(row.month, (total += row.interest));
    }
    return paid.get(month) ?? (month < loan.from ? 0 : total);
  };
  return (month) => {
    const latest = valuations.filter((v) => v.from <= month).at(-1);
    if (!latest) return loan.propertyValue;
    let value = latest.value;
    if (latest.addsInterest) value += interestUntil(month) - interestUntil(latest.from);
    if (latest.growsWithInflation) value *= priceFactor(data, latest.from, month);
    return value;
  };
}

export const propertyValueAt = (data: FinplanData, loan: Loan, month: Month): number | undefined => homeValuer(data, loan)(month);

export const repaymentHappensIn = (repayment: Repayment, month: Month): boolean =>
  repayment.recurrence === 'once'
    ? repayment.from === month
    : month >= repayment.from && (repayment.until === undefined || month <= repayment.until);

/**
 * The loan month by month, from its start until it is repaid.
 * A debt recorded in a closed month replaces the computed one, and the instalment is worked out again from it.
 * As contracted, the records are left out: the loan as the rates alone give it.
 */
export function loanSchedule(data: FinplanData, loan: Loan, repayments: Repayment[], asContracted = false): DebtRow[] {
  const closed = new Map((asContracted ? [] : data.months.filter((m) => m.closed)).map((m) => [m.month, m.debts?.[loan.id]]));
  const own = repayments.filter((r) => r.loanId === loan.id);
  let balance = closed.get(loan.from) ?? loan.amount;
  let end = loan.end;
  let payment: number | null = null;
  let rate: number | null = null;
  const rows: DebtRow[] = [{ month: loan.from, balance, interest: 0, capital: 0, extra: 0, fee: 0, rate: loanRateAt(loan, loan.from).annualRate }];

  for (let month = addMonths(loan.from, 1); month <= loan.end && balance > 0; month = addMonths(month, 1)) {
    const period = loanRateAt(loan, month);
    const monthly = period.annualRate / 12;
    const left = monthIndex(end) - monthIndex(month) + 1;
    if (payment === null || period.annualRate !== rate) payment = annuity(balance, monthly, left);
    rate = period.annualRate;

    let interest = balance * monthly;
    let capital = left <= 1 ? balance : Math.min(balance, Math.max(0, payment - interest));
    let extra = 0;
    let fee = 0;
    const recorded = closed.get(month);
    if (recorded !== undefined) {
      capital = balance - recorded;
      // No capital repaid means no instalment was due yet.
      if (Math.abs(capital) < 0.005) interest = 0;
      balance = recorded;
      payment = null;
    } else {
      balance -= capital;
      for (const repayment of closed.has(month) ? [] : own) {
        if (!repaymentHappensIn(repayment, month)) continue;
        const amount = Math.min(repayment.amount, balance);
        if (amount <= 0) continue;
        balance -= amount;
        extra += amount;
        fee += amount * (period.earlyRepaymentFee ?? 0);
        const instalments = repayment.effect === 'term' && payment !== null ? instalmentsFor(balance, monthly, payment) : null;
        if (instalments === null) payment = null;
        else {
          const sooner = addMonths(month, Math.ceil(instalments - 1e-9));
          if (sooner < end) end = sooner;
        }
      }
      if (balance < 0.005) balance = 0;
    }
    rows.push({ month, balance, interest, capital, extra, fee, rate });
  }
  return rows;
}

export interface LoanTotals {
  /** The month of the last instalment, when the debt reaches zero. */
  paidOff: Month | null;
  /** The instalment (interest and capital) of the first month counted. */
  instalment: number;
  interest: number;
  capital: number;
  extra: number;
  fees: number;
}

/** What a loan still costs from a month on. */
export function loanTotals(rows: DebtRow[], from: Month): LoanTotals {
  const counted = rows.filter((row) => row.month >= from);
  const sum = (pick: (row: DebtRow) => number) => counted.reduce((total, row) => total + pick(row), 0);
  const first = counted[0];
  return {
    paidOff: rows.find((row) => row.balance === 0)?.month ?? null,
    instalment: first ? first.interest + first.capital : 0,
    interest: sum((row) => row.interest),
    capital: sum((row) => row.capital),
    extra: sum((row) => row.extra),
    fees: sum((row) => row.fee),
  };
}
