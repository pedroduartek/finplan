import { describe, expect, it } from 'vitest';
import { exampleData } from '../src/domain/example';
import { addItem, eventOnlyCategories, itemNames, monthLines, plannedItems } from '../src/domain/items';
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

describe('addItem', () => {
  const jantar = { name: 'Jantar fora', amount: 45 };
  const add = (data: FinplanData, month: string, item = jantar, budget = 3250) =>
    parseData(addItem(data, 'base', month, 'one-off', item, 'Outros', budget));
  const record = (data: FinplanData, month: string) => data.months.find((m) => m.month === month)!;

  it('starts from the plan lines and takes the new line out of the rest', () => {
    const data = add(withEvent(), '2027-05');
    expect(record(data, '2027-05')).toEqual({
      month: '2027-05', closed: false, amounts: { 'one-off': 3250 },
      items: { 'one-off': [{ name: 'Telhado', amount: 3000 }, { name: 'Outros', amount: 205 }, jantar] },
    });
  });

  it('drops the rest when the spending goes past it and lets the total grow', () => {
    const data = add(withEvent(), '2027-05', { name: 'Sofá', amount: 400.5 });
    expect(record(data, '2027-05').items).toEqual({ 'one-off': [{ name: 'Telhado', amount: 3000 }, { name: 'Sofá', amount: 400.5 }] });
    expect(record(data, '2027-05').amounts['one-off']).toBe(3400.5);
  });

  it('keeps stored lines and appends the new one', () => {
    const start = parseData(setForecast(withEvent(), '2027-05', { 'one-off': 120 }, undefined, { 'one-off': [{ name: 'Pneus', amount: 100 }, { name: 'Outros', amount: 20 }] }));
    const data = add(start, '2027-05', { name: 'Café', amount: 5.25 });
    expect(record(data, '2027-05').items).toEqual({ 'one-off': [{ name: 'Pneus', amount: 100 }, { name: 'Outros', amount: 14.75 }, { name: 'Café', amount: 5.25 }] });
    expect(record(data, '2027-05').amounts['one-off']).toBe(120);
  });

  it('turns a stored amount without lines into a rest line', () => {
    const start = parseData(setForecast(withEvent(), '2027-05', { 'one-off': 100 }));
    const data = add(start, '2027-05');
    expect(record(data, '2027-05').items).toEqual({ 'one-off': [{ name: 'Outros', amount: 55 }, jantar] });
  });

  it('takes the amount from the last rest line first and only then from earlier ones', () => {
    const start = parseData(setForecast(withEvent(), '2027-05', { 'one-off': 120 }, undefined, { 'one-off': [{ name: 'Outros', amount: 100 }, { name: 'Outros', amount: 20 }] }));
    const data = add(start, '2027-05');
    expect(record(data, '2027-05').items).toEqual({ 'one-off': [{ name: 'Outros', amount: 75 }, jantar] });
    expect(record(data, '2027-05').amounts['one-off']).toBe(120);
  });

  it('starts with no lines when the stored amount is zero', () => {
    const start = parseData(setForecast(withEvent(), '2027-05', { 'one-off': 0 }));
    expect(monthLines(start, 'base', '2027-05', 'one-off', 3250, 'Outros')).toEqual([]);
    expect(record(add(start, '2027-05'), '2027-05').items).toEqual({ 'one-off': [jantar] });
  });

  it('keeps the other categories, their lines and the note of the month', () => {
    const start = withEvent();
    start.categories.find((c) => c.id === 'leisure')!.itemised = true;
    const leisure = [{ name: 'Cinema', amount: 30 }];
    const withForecast = parseData(setForecast(start, '2027-05', { rent: 999, leisure: 30 }, 'Mês de obras', { leisure }));
    const data = add(withForecast, '2027-05');
    expect(record(data, '2027-05')).toEqual({
      month: '2027-05', closed: false, amounts: { rent: 999, leisure: 30, 'one-off': 3250 },
      items: { leisure, 'one-off': [{ name: 'Telhado', amount: 3000 }, { name: 'Outros', amount: 205 }, jantar] },
      note: 'Mês de obras',
    });
  });

  it('refuses a closed month', () => {
    expect(() => addItem(withEvent(), 'base', '2026-06', 'one-off', jantar, 'Outros', 0)).toThrow(/already closed/);
  });
});
