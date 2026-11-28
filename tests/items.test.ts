import { describe, expect, it } from 'vitest';
import { exampleData } from '../src/domain/example';
import { eventOnlyCategories, itemNames, plannedItems } from '../src/domain/items';
import { closeMonth, setForecast, updateClosedMonth } from '../src/domain/operations';
import { InvalidDataError, parseData, type FinplanData } from '../src/domain/schema';

const withEvent = (): FinplanData => {
  const data = exampleData();
  data.scenarios[0]!.events.push({ id: 'e-roof', name: 'Telhado', categoryId: 'one-off', amount: 3000, recurrence: 'once', from: '2027-05' });
  return data;
};

describe('month items', () => {
  const values = { amounts: { 'salary-a': 2100, 'one-off': 500 }, balances: { cash: 20000 } };

  it('keeps the named lines of a closed month and drops them when they are gone', () => {
    const items = { 'one-off': [{ name: 'Dentista', amount: 200 }, { name: 'Pneus', amount: 300 }], leisure: [] };
    const closed = parseData(closeMonth(parseData(exampleData()), '2026-07', { ...values, items }));
    expect(closed.months.at(-1)!.items).toEqual({ 'one-off': items['one-off'] });
    const corrected = parseData(updateClosedMonth(closed, '2026-07', values));
    expect(corrected.months.at(-1)!.items).toBeUndefined();
  });

  it('keeps the lines of a forecast', () => {
    const items = { 'one-off': [{ name: 'Obras', amount: 900 }] };
    const data = parseData(setForecast(parseData(exampleData()), '2027-02', { 'one-off': 900 }, undefined, items));
    expect(data.months.at(-1)).toEqual({ month: '2027-02', closed: false, amounts: { 'one-off': 900 }, items });
  });

  it('rejects lines that do not add up to the amount or belong to no category', () => {
    const closeWith = (items: Record<string, { name: string; amount: number }[]>) =>
      () => parseData(closeMonth(parseData(exampleData()), '2026-07', { ...values, items }));
    expect(closeWith({ 'one-off': [{ name: 'Dentista', amount: 200 }] })).toThrow(InvalidDataError);
    expect(closeWith({ 'one-off': [{ name: 'Dentista', amount: 500 }], nowhere: [{ name: 'Outro', amount: 0 }] })).toThrow(/Unknown category/);
  });
});

describe('plannedItems', () => {
  it('gives one line per event of the month and one for the rest of the budget', () => {
    const data = withEvent();
    expect(plannedItems(data, 'base', '2027-05', 'one-off', 3000, 'Rest')).toEqual([{ name: 'Telhado', amount: 3000 }]);
    expect(plannedItems(data, 'base', '2027-05', 'one-off', 3250, 'Rest')).toEqual([{ name: 'Telhado', amount: 3000 }, { name: 'Rest', amount: 250 }]);
    expect(plannedItems(data, 'base', '2027-06', 'one-off', 0, 'Rest')).toEqual([]);
  });
});

describe('itemNames', () => {
  it('lists the names of past lines and of events, most used first', () => {
    const data = withEvent();
    data.months[0]!.items = { 'one-off': [{ name: 'Dentista', amount: 0 }] };
    data.months[1]!.items = { 'one-off': [{ name: 'Dentista', amount: 0 }, { name: 'Pneus', amount: 0 }] };
    expect(itemNames(data, 'one-off')).toEqual(['Dentista', 'Pneus', 'Telhado']);
    expect(itemNames(data, 'leisure')).toEqual([]);
  });
});

describe('eventOnlyCategories', () => {
  it('finds the categories that have events and no monthly amount', () => {
    const found = eventOnlyCategories(exampleData(), 'base');
    expect(found.has('holiday-pay')).toBe(true);
    expect(found.has('insurance')).toBe(true);
    expect(found.has('rent')).toBe(false);
  });
});
