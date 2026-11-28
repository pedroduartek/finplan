import { useEffect, useRef, useState } from 'react';
import { worthWithHome, type MonthResult } from '../../domain/engine';
import { plannedItems } from '../../domain/items';
import { yearOf } from '../../domain/month';
import type { Category } from '../../domain/schema';
import { Card, Empty, Field } from '../components/ui';
import { monthShort } from '../format';
import { currentMonth, GROUP_LABELS, OTHER_ITEMS } from '../helpers';
import { useData } from '../store';

const plain = new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });

interface Row {
  key: string;
  label: string;
  kind: 'section' | 'value' | 'total';
  pick?: (result: MonthResult) => number | null;
  /** The named lines behind a figure, shown when the pointer rests on it. */
  detail?: (result: MonthResult) => string | undefined;
}

const GROUPS = ['needs', 'wants', 'extras'] as const;

/** Every month of a scenario as one wide table, months across and one line per figure, as a spreadsheet would show it. */
export function SheetScreen() {
  const { data, projection, baseScenarioId } = useData();
  const [scenarioId, setScenarioId] = useState(baseScenarioId);
  const all = projection(data.scenarios.some((s) => s.id === scenarioId) ? scenarioId : baseScenarioId);
  const years = [...new Set(all.map((r) => yearOf(r.month)))];
  const [first, setFirst] = useState<number | null>(null);
  const [last, setLast] = useState<number | null>(null);
  const from = first ?? years[0] ?? 0;
  const until = last ?? years.at(-1) ?? 0;
  const results = all.filter((r) => yearOf(r.month) >= from && yearOf(r.month) <= until);
  const today = currentMonth();
  const scroller = useRef<HTMLDivElement>(null);
  const todayCell = useRef<HTMLTableCellElement>(null);

  // Opens on the current month instead of the first one on record.
  useEffect(() => {
    const cell = todayCell.current;
    if (!scroller.current || !cell) return;
    // One month of context, starting on a column edge: the label column covers what is left of it.
    const previous = cell.previousElementSibling as HTMLElement | null;
    const label = cell.parentElement?.firstElementChild as HTMLElement | null;
    const start = previous && previous !== label ? previous : cell;
    const edge = label?.getBoundingClientRect().right ?? scroller.current.getBoundingClientRect().left;
    scroller.current.scrollLeft += start.getBoundingClientRect().left - edge;
  }, []);

  if (all.length === 0) {
    return (
      <>
        <header className="page-header"><div><h1>Folha</h1><p>Ainda não há meses para mostrar.</p></div></header>
        <Card><Empty>Feche o primeiro mês ou crie regras em Pressupostos para ver os valores aqui.</Empty></Card>
      </>
    );
  }

  const records = new Map(data.months.map((m) => [m.month, m]));
  const detailOf = (category: Category, r: MonthResult): string | undefined => {
    const record = records.get(r.month);
    const amount = r.amounts[category.id] ?? 0;
    const items = record?.items?.[category.id]
      ?? (r.status !== 'closed' && record?.amounts[category.id] === undefined ? plannedItems(data, scenarioId, r.month, category.id, amount, OTHER_ITEMS) : []);
    if (items.length === 0 || items.every((item) => item.name === OTHER_ITEMS)) return undefined;
    return items.map((item) => `${item.name}: ${plain.format(item.amount)}`).join('\n');
  };
  const shown = (category: Category) => !category.archived || all.some((r) => Math.abs(r.amounts[category.id] ?? 0) >= 0.005);
  const lines = (categories: Category[]): Row[] =>
    categories.filter(shown).map((c) => ({ key: c.id, label: c.name, kind: 'value', pick: (r) => r.amounts[c.id] ?? 0, detail: c.itemised ? (r) => detailOf(c, r) : undefined }));
  const sumOf = (categories: Category[]) => (r: MonthResult) => categories.reduce((total, c) => total + (r.amounts[c.id] ?? 0), 0);
  const expenses = data.categories.filter((c) => c.kind === 'expense');

  const rows: Row[] = [
    { key: 'income', label: 'Rendimento', kind: 'section' },
    ...lines(data.categories.filter((c) => c.kind === 'income')),
    { key: 'income-total', label: 'Total de rendimento', kind: 'total', pick: (r) => r.income },
    { key: 'expenses', label: 'Despesas', kind: 'section' },
    ...GROUPS.flatMap((group): Row[] => {
      const own = expenses.filter((c) => c.group === group);
      if (own.filter(shown).length === 0) return [];
      return [...lines(own), { key: `group-${group}`, label: `Total de ${GROUP_LABELS[group].toLowerCase()}`, kind: 'total', pick: sumOf(own) }];
    }),
    ...lines(expenses.filter((c) => !c.group)),
    { key: 'expenses-total', label: 'Total de despesas', kind: 'total', pick: (r) => r.expenses },
    { key: 'invested', label: 'Investimento', kind: 'section' },
    ...lines(data.categories.filter((c) => c.kind === 'investment')),
    { key: 'invested-total', label: 'Total investido', kind: 'total', pick: (r) => r.invested },
    { key: 'result', label: 'Resultado', kind: 'section' },
    { key: 'remaining', label: 'Sobra', kind: 'total', pick: (r) => r.remaining },
    { key: 'balances', label: 'Saldos no fim do mês', kind: 'section' },
    ...data.assets.map((asset): Row => ({ key: `asset-${asset.id}`, label: asset.name, kind: 'value', pick: (r) => r.balances[asset.id] ?? 0 })),
    { key: 'net-worth', label: (data.loans ?? []).length > 0 ? 'Património financeiro' : 'Património', kind: 'total', pick: (r) => r.netWorth },
    { key: 'gains', label: 'Ganhos dos investimentos', kind: 'value', pick: (r) => r.investmentGains },
    { key: 'deviation', label: 'Diferença por explicar', kind: 'value', pick: (r) => r.deviation },
    ...((data.loans ?? []).length === 0 ? [] : [
      { key: 'loans', label: 'Crédito', kind: 'section' },
      ...(data.loans ?? []).flatMap((loan): Row[] => [
        { key: `interest-${loan.id}`, label: `Juros de ${loan.name}`, kind: 'value', pick: (r) => r.debts[loan.id]?.interest ?? 0 },
        { key: `capital-${loan.id}`, label: `Capital de ${loan.name}`, kind: 'value', pick: (r) => (r.debts[loan.id]?.capital ?? 0) + (r.debts[loan.id]?.extra ?? 0) },
        { key: `debt-${loan.id}`, label: `Dívida de ${loan.name}`, kind: 'value', pick: (r) => r.debts[loan.id]?.balance ?? 0 },
      ]),
      { key: 'with-home', label: 'Património', kind: 'total', pick: worthWithHome },
    ] satisfies Row[]),
  ];

  const yearSelect = (label: string, value: number, onChange: (year: number) => void, allowed: number[]) => (
    <Field label={label}>
      <select aria-label={label} value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {allowed.map((year) => <option key={year} value={year}>{year}</option>)}
      </select>
    </Field>
  );

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Folha</h1>
          <p>Todos os valores, mês a mês. Os meses a sombreado estão fechados e mostram o que aconteceu; os outros são a previsão do cenário.</p>
        </div>
        <div className="toolbar">
          {data.scenarios.length > 1 && (
            <Field label="Cenário">
              <select aria-label="Cenário" value={scenarioId} onChange={(event) => setScenarioId(event.target.value)}>
                {data.scenarios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
          )}
          {yearSelect('Desde', from, setFirst, years.filter((year) => year <= until))}
          {yearSelect('Até', until, setLast, years.filter((year) => year >= from))}
        </div>
      </header>

      <div className="sheet-scroll" ref={scroller}>
        <table className="sheet">
          <thead>
            <tr>
              <th className="label">Mês</th>
              {results.map((r) => (
                <th key={r.month} ref={r.month === today ? todayCell : undefined} className={`${r.status === 'closed' ? 'real' : ''} ${r.month === today ? 'today' : ''}`}>
                  <a href={`#/mes/${r.month}`} title={r.status === 'closed' ? 'Mês fechado' : 'Previsão'}>{monthShort(r.month)}</a>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className={row.kind}>
                <td className="label">{row.label}</td>
                {row.kind === 'section'
                  ? <td colSpan={results.length} />
                  : results.map((r) => {
                    const value = row.pick!(r);
                    const zero = value === null || Math.abs(value) < 0.005;
                    const detail = row.detail?.(r);
                    return (
                      <td key={r.month} title={detail} className={`${r.status === 'closed' ? 'real' : ''} ${zero ? 'zero' : value < 0 ? 'negative' : ''} ${detail ? 'detailed' : ''}`}>
                        {value === null ? '' : plain.format(zero ? 0 : value)}
                      </td>
                    );
                  })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
