import { describe, expect, it } from 'vitest';
import { exampleData } from '../src/domain/example';
import { closeMonth, reopenLastMonth, setForecast, updateClosedMonth } from '../src/domain/operations';
import { emptyData, InvalidDataError, parseData, type FinplanData } from '../src/domain/schema';

const problemsOf = (change: (data: FinplanData) => void): string[] => {
  const data = exampleData();
  change(data);
  try {
    parseData(data);
  } catch (error) {
    if (error instanceof InvalidDataError) return error.problems;
    throw error;
  }
  return [];
};

describe('parseData', () => {
  it('accepts the example and an empty file', () => {
    expect(parseData(exampleData()).categories.length).toBeGreaterThan(0);
    expect(parseData(emptyData('2040-12')).months).toEqual([]);
  });

  it('rejects what is not a data file', () => {
    expect(() => parseData(null)).toThrow(InvalidDataError);
    expect(() => parseData([])).toThrow(InvalidDataError);
    expect(() => parseData({})).toThrow(/schemaVersion/);
  });

  it('refuses a file from a newer version instead of dropping what it does not know', () => {
    expect(() => parseData({ ...exampleData(), schemaVersion: 99 })).toThrow(/newer version/);
  });

  it('rejects amounts that are not numbers', () => {
    expect(problemsOf((d) => { (d.months[0]!.amounts as Record<string, unknown>).rent = '950'; })).not.toEqual([]);
    expect(problemsOf((d) => { d.months[0]!.amounts.rent = Number.NaN; })).not.toEqual([]);
  });

  it('rejects broken references', () => {
    expect(problemsOf((d) => { d.months[0]!.amounts.unknown = 1; }).join()).toMatch(/Unknown category/);
    expect(problemsOf((d) => { d.months[0]!.balances!.unknown = 1; }).join()).toMatch(/Unknown asset/);
    expect(problemsOf((d) => { d.scenarios[0]!.rules[0]!.categoryId = 'unknown'; }).join()).toMatch(/Unknown category/);
    expect(problemsOf((d) => { d.scenarios[1]!.parentId = 'unknown'; }).join()).toMatch(/parent/);
    expect(problemsOf((d) => { d.categories.find((c) => c.kind === 'investment')!.assetId = 'cash'; }).join()).toMatch(/investment asset/);
  });

  it('rejects duplicates', () => {
    expect(problemsOf((d) => { d.categories.push({ ...d.categories[0]! }); }).join()).toMatch(/Duplicate category/);
    expect(problemsOf((d) => { d.months.push({ ...d.months[0]! }); }).join()).toMatch(/Duplicate month/);
    expect(problemsOf((d) => { d.scenarios[0]!.rules.push({ ...d.scenarios[0]!.rules[0]!, id: 'other' }); }).join()).toMatch(/More than one rule/);
  });

  it('requires one cash asset and a cash balance in closed months', () => {
    expect(problemsOf((d) => { d.assets.push({ id: 'cash2', name: 'Other', kind: 'cash' }); }).join()).toMatch(/one cash asset/);
    expect(problemsOf((d) => { delete d.months[0]!.balances!.cash; }).join()).toMatch(/cash balance/);
  });

  it('requires closed months in sequence, before any forecast', () => {
    expect(problemsOf((d) => { d.months.splice(3, 1); }).join()).toMatch(/consecutive/);
    expect(problemsOf((d) => { d.months[2]!.closed = false; }).join()).toMatch(/consecutive|forecast month/);
  });

  it('requires months for a yearly event and a start before the end', () => {
    expect(problemsOf((d) => { d.scenarios[0]!.events[0]!.monthsOfYear = []; }).join()).toMatch(/at least one month/);
    expect(problemsOf((d) => { d.scenarios[0]!.events[0]!.until = '2020-01'; }).join()).toMatch(/end cannot come before/);
  });
});

describe('operations', () => {
  const values = { amounts: { 'salary-a': 2100, rent: 950, leisure: 0 }, balances: { cash: 20000, funds: 7000, pension: 9000 } };

  it('closes the next month and nothing else', () => {
    const data = parseData(exampleData());
    const closed = parseData(closeMonth(data, '2026-07', values));
    const record = closed.months.find((m) => m.month === '2026-07')!;
    expect(record.closed).toBe(true);
    expect(record.amounts).toEqual({ 'salary-a': 2100, rent: 950 });
    expect(data.months.some((m) => m.month === '2026-07')).toBe(false);
    expect(() => closeMonth(data, '2026-09', values)).toThrow(/next month to close is 2026-07/);
  });

  it('replaces a forecast when its month is closed', () => {
    const data = setForecast(parseData(exampleData()), '2026-07', { leisure: 900 });
    const closed = parseData(closeMonth(data, '2026-07', values));
    expect(closed.months.filter((m) => m.month === '2026-07')).toHaveLength(1);
  });

  it('starts the history at any month when nothing is closed yet', () => {
    const data = emptyData('2040-12');
    data.categories.push({ id: 'salary-a', name: 'Salary', kind: 'income' }, { id: 'rent', name: 'Rent', kind: 'expense' }, { id: 'leisure', name: 'Leisure', kind: 'expense' });
    const closed = parseData(closeMonth(data, '2026-03', { amounts: values.amounts, balances: { cash: 100 } }));
    expect(closed.months.map((m) => m.month)).toEqual(['2026-03']);
  });

  it('corrects a closed month', () => {
    const data = parseData(exampleData());
    const updated = parseData(updateClosedMonth(data, '2026-06', { ...values, note: 'Corrected' }));
    const record = updated.months.find((m) => m.month === '2026-06')!;
    expect(record.balances!.cash).toBe(20000);
    expect(record.note).toBe('Corrected');
    expect(() => updateClosedMonth(data, '2027-01', values)).toThrow(/not a closed month/);
  });

  it('reopens the last closed month as a forecast', () => {
    const data = parseData(exampleData());
    const reopened = parseData(reopenLastMonth(data));
    const record = reopened.months.find((m) => m.month === '2026-06')!;
    expect(record.closed).toBe(false);
    expect(record.balances).toBeUndefined();
  });

  it('sets and clears a forecast, never over a closed month', () => {
    const data = parseData(exampleData());
    const set = parseData(setForecast(data, '2027-02', { leisure: 900 }));
    expect(set.months.at(-1)).toEqual({ month: '2027-02', closed: false, amounts: { leisure: 900 } });
    const cleared = setForecast(set, '2027-02', {});
    expect(cleared.months.some((m) => m.month === '2027-02')).toBe(false);
    expect(() => setForecast(data, '2026-06', { leisure: 1 })).toThrow(/already closed/);
  });
});
