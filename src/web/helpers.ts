import { useState } from 'react';
import { monthOfDate, type Month } from '../domain/month';
import type { Category, FinplanData, Scenario } from '../domain/schema';

export const currentMonth = (): Month => monthOfDate(new Date());

/** A choice kept in this browser. Storage can be missing or blocked, so every access may fail. */
export function useRemembered<T extends string>(key: string, allowed: readonly T[], initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key) as T | null;
      return stored !== null && allowed.includes(stored) ? stored : initial;
    } catch { return initial; }
  });
  return [value, (chosen) => {
    setValue(chosen);
    try { localStorage.setItem(key, chosen); } catch { /* the choice lasts for this visit only */ }
  }];
}

export const KIND_LABELS: Record<Category['kind'], string> = {
  income: 'Rendimento',
  expense: 'Despesa',
  investment: 'Investimento',
};

/** The name of a line that has no description of its own. */
export const OTHER_ITEMS = 'Outros';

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
