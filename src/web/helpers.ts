import { monthOfDate, type Month } from '../domain/month';
import type { Category, FinplanData, Scenario } from '../domain/schema';

export const currentMonth = (): Month => monthOfDate(new Date());

export const KIND_LABELS: Record<Category['kind'], string> = {
  income: 'Rendimento',
  expense: 'Despesa',
  investment: 'Investimento',
};

export const GROUP_LABELS: Record<NonNullable<Category['group']>, string> = {
  needs: 'Necessidades',
  wants: 'Desejos',
  extras: 'Extras',
};

export const CHART_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)'];
export const chartColor = (index: number): string => CHART_COLORS[index % CHART_COLORS.length]!;

export const categoryName = (data: FinplanData, id: string): string =>
  data.categories.find((c) => c.id === id)?.name ?? id;

export const assetName = (data: FinplanData, id: string): string =>
  data.assets.find((a) => a.id === id)?.name ?? id;

/** Returns the data with one scenario replaced by the result of the change. */
export function changeScenario(data: FinplanData, scenarioId: string, change: (scenario: Scenario) => Scenario): FinplanData {
  return { ...data, scenarios: data.scenarios.map((s) => (s.id === scenarioId ? change(structuredClone(s)) : s)) };
}

export const goTo = (path: string): void => {
  window.location.hash = `#/${path}`;
};
