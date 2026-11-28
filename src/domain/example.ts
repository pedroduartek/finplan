import { addMonths, monthOfYear } from './month';
import { CURRENT_SCHEMA_VERSION, type FinplanData, type MonthRecord } from './schema';

/**
 * A made-up household, to try the app without real data and to test the engine.
 * Deterministic: no dates or random numbers.
 */
export function exampleData(): FinplanData {
  const firstMonth = '2025-01';
  const closedMonths = 18;
  const months: MonthRecord[] = [];
  let cash = 12000;
  let funds = 3000;
  let pension = 5000;

  for (let i = 0; i < closedMonths; i++) {
    const month = addMonths(firstMonth, i);
    const moy = monthOfYear(month);
    const amounts: Record<string, number> = {
      'salary-a': 2100,
      'salary-b': 1650,
      rent: 950,
      groceries: 480 + ((i * 37) % 60),
      utilities: 210 + ((i * 13) % 45),
      leisure: 300 + ((i * 53) % 120),
      'funds-contribution': 200,
    };
    if (moy === 6 || moy === 12) amounts['holiday-pay'] = 2100;
    if (moy === 3) amounts.insurance = 420;
    if (moy === 12) amounts['pension-contribution'] = 1500;
    if (i === 7) amounts['one-off'] = 1800;

    const income = (amounts['salary-a'] ?? 0) + (amounts['salary-b'] ?? 0) + (amounts['holiday-pay'] ?? 0);
    const spent = (amounts.rent ?? 0) + (amounts.groceries ?? 0) + (amounts.utilities ?? 0) + (amounts.leisure ?? 0)
      + (amounts.insurance ?? 0) + (amounts['one-off'] ?? 0);
    const invested = (amounts['funds-contribution'] ?? 0) + (amounts['pension-contribution'] ?? 0);
    // A small unexplained difference every month, as in real life.
    cash += income - spent - invested - ((i * 29) % 70);
    funds = (funds + 200) * (1.002 + ((i * 7) % 5) / 1000);
    pension = (pension + (amounts['pension-contribution'] ?? 0)) * (moy === 12 ? 1.02 : 1);
    const planned: Record<string, number> = {
      'salary-a': 2100, 'salary-b': 1650, rent: 950, groceries: 500, utilities: 225, leisure: 340, 'funds-contribution': 200,
    };
    if (moy === 6 || moy === 12) planned['holiday-pay'] = 2100;
    if (moy === 3) planned.insurance = 400;
    if (moy === 12) planned['pension-contribution'] = 1500;
    months.push({
      month,
      closed: true,
      amounts,
      planned,
      balances: { cash, funds: Math.round(funds * 100) / 100, pension: Math.round(pension * 100) / 100 },
    });
  }

  const planFrom = addMonths(firstMonth, closedMonths);
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    revision: 0,
    updatedAt: '2026-07-01T00:00:00.000Z',
    settings: { horizon: '2041-12', inflation: 0.02 },
    goals: [
      { id: 'goal-cushion', name: 'Fundo de emergência', kind: 'emergency', months: 6 },
      { id: 'goal-funds', name: 'Fundos para a entrada de uma casa', kind: 'asset', assetId: 'funds', amount: 30000, by: '2032-12' },
      { id: 'goal-worth', name: 'Património de 250 mil euros', kind: 'netWorth', amount: 250000 },
    ],
    assets: [
      { id: 'cash', name: 'Conta', kind: 'cash' },
      { id: 'funds', name: 'Fundos', kind: 'investment' },
      { id: 'pension', name: 'Reforma', kind: 'investment' },
    ],
    categories: [
      { id: 'salary-a', name: 'Salário A', kind: 'income' },
      { id: 'salary-b', name: 'Salário B', kind: 'income' },
      { id: 'holiday-pay', name: 'Subsídios', kind: 'income' },
      { id: 'rent', name: 'Renda', kind: 'expense', group: 'needs' },
      { id: 'groceries', name: 'Supermercado', kind: 'expense', group: 'needs' },
      { id: 'utilities', name: 'Despesas da casa', kind: 'expense', group: 'needs' },
      { id: 'insurance', name: 'Seguros', kind: 'expense', group: 'needs' },
      { id: 'leisure', name: 'Lazer', kind: 'expense', group: 'wants' },
      { id: 'one-off', name: 'Extras', kind: 'expense', group: 'extras', itemised: true },
      { id: 'funds-contribution', name: 'Fundos', kind: 'investment', assetId: 'funds' },
      { id: 'pension-contribution', name: 'Reforma', kind: 'investment', assetId: 'pension' },
    ],
    months,
    scenarios: [
      {
        id: 'base',
        name: 'Base',
        rules: [
          { id: 'r-salary-a', categoryId: 'salary-a', from: planFrom, monthlyAmount: 2100, annualGrowth: 0.02 },
          { id: 'r-salary-b', categoryId: 'salary-b', from: planFrom, monthlyAmount: 1650, annualGrowth: 0.02 },
          { id: 'r-rent', categoryId: 'rent', from: planFrom, monthlyAmount: 950, annualGrowth: 0.02 },
          { id: 'r-groceries', categoryId: 'groceries', from: planFrom, monthlyAmount: 510, annualGrowth: 0.03 },
          { id: 'r-utilities', categoryId: 'utilities', from: planFrom, monthlyAmount: 230, annualGrowth: 0.03 },
          { id: 'r-leisure', categoryId: 'leisure', from: planFrom, monthlyAmount: 350, annualGrowth: 0.02 },
          { id: 'r-funds', categoryId: 'funds-contribution', from: planFrom, monthlyAmount: 200 },
        ],
        events: [
          { id: 'e-holiday', name: 'Subsídios de férias e Natal', categoryId: 'holiday-pay', amount: 0, basedOnCategoryId: 'salary-a', recurrence: 'yearly', from: planFrom, monthsOfYear: [6, 12] },
          { id: 'e-insurance', name: 'Seguro anual', categoryId: 'insurance', amount: 420, recurrence: 'yearly', from: planFrom, monthsOfYear: [3] },
          { id: 'e-pension', name: 'Reforço anual da reforma', categoryId: 'pension-contribution', amount: 1500, recurrence: 'yearly', from: planFrom, monthsOfYear: [12] },
        ],
        assetGrowth: [
          { id: 'g-funds', assetId: 'funds', from: planFrom, annualRate: 0.04, compounding: 'monthly' },
          { id: 'g-pension', assetId: 'pension', from: planFrom, annualRate: 0.02, compounding: 'yearly' },
        ],
      },
      {
        id: 'high-prices',
        name: 'Preços altos',
        parentId: 'base',
        rules: [
          { id: 'r-groceries-high', categoryId: 'groceries', from: '2028-01', annualGrowth: 0.1 },
          { id: 'r-utilities-high', categoryId: 'utilities', from: '2028-01', annualGrowth: 0.08 },
        ],
        events: [],
        assetGrowth: [],
      },
    ],
  };
}
