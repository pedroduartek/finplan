import { useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { lastClosedMonth, summarizeYears, type MonthResult } from '../../domain/engine';
import { addMonths, type Month } from '../../domain/month';
import { monthTooltip, moneyTick, yearTick, yearTicks } from '../components/charts';
import { Card, Empty, Field } from '../components/ui';
import { money, monthLabel, percent, signedMoney } from '../format';
import { chartColor, currentMonth } from '../helpers';
import { useData } from '../store';

interface Metric {
  id: string;
  label: string;
  pick: (result: MonthResult) => number;
}

export function Projection() {
  const { data, projection, baseScenarioId } = useData();
  const metrics: Metric[] = [
    { id: 'netWorth', label: 'Património', pick: (r) => r.netWorth },
    ...data.assets.map((asset) => ({ id: `asset:${asset.id}`, label: asset.name, pick: (r: MonthResult) => r.balances[asset.id] ?? 0 })),
    { id: 'income', label: 'Rendimento do mês', pick: (r) => r.income },
    { id: 'expenses', label: 'Despesas do mês', pick: (r) => r.expenses },
    { id: 'remaining', label: 'Sobra do mês', pick: (r) => r.remaining },
  ];
  const [metricId, setMetricId] = useState('netWorth');
  const [hidden, setHidden] = useState<string[]>([]);
  const [tableScenario, setTableScenario] = useState(baseScenarioId);
  const metric = metrics.find((m) => m.id === metricId) ?? metrics[0]!;

  const scenarios = data.scenarios.map((scenario, index) => ({ scenario, color: chartColor(index), results: projection(scenario.id) }));
  const shown = scenarios.filter((s) => !hidden.includes(s.scenario.id));
  const base = scenarios[0]!;
  if (base.results.length === 0) {
    return (
      <>
        <header className="page-header"><div><h1>Projeção</h1></div></header>
        <Card><Empty>Sem meses nem pressupostos, ainda não há nada para projetar.</Empty></Card>
      </>
    );
  }

  const months = base.results.map((r) => r.month);
  const byMonth = new Map(shown.map((s) => [s.scenario.id, new Map(s.results.map((r) => [r.month, r]))]));
  const chart = months.map((month) => {
    const point: Record<string, number | string> = { month };
    for (const s of shown) {
      const result = byMonth.get(s.scenario.id)?.get(month);
      if (result) point[s.scenario.id] = metric.pick(result);
    }
    return point;
  });

  const lastClosed = lastClosedMonth(data);
  const today = currentMonth();
  const reference: Month = lastClosed ?? months[0]!;
  const todayOnChart = months.includes(today) ? today : reference;
  const marks = [0, 5, 10, 15, 20, 25, 30]
    .map((years) => ({ years, month: addMonths(reference, years * 12) }))
    .filter((mark) => months.includes(mark.month));
  const valueAt = (results: MonthResult[], month: Month) => {
    const result = results.find((r) => r.month === month);
    return result ? metric.pick(result) : null;
  };

  const tableResults = (scenarios.find((s) => s.scenario.id === tableScenario) ?? base).results;
  const years = summarizeYears(tableResults);

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Projeção</h1>
          <p>Até {monthLabel(data.settings.horizon)}. Os meses fechados são iguais em todos os cenários.</p>
        </div>
        <Field label="Indicador">
          <select value={metric.id} onChange={(event) => setMetricId(event.target.value)}>
            {metrics.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </Field>
      </header>

      <Card title={metric.label} actions={
        <div className="chips">
          {scenarios.map((s) => {
            const on = !hidden.includes(s.scenario.id);
            return (
              <button key={s.scenario.id} type="button" className={`chip ${on ? 'on' : ''}`} aria-pressed={on}
                onClick={() => setHidden((previous) => (on ? [...previous, s.scenario.id] : previous.filter((id) => id !== s.scenario.id)))}>
                <span className="dot" style={{ background: s.color }} />{s.scenario.name}
              </button>
            );
          })}
        </div>
      }>
        {shown.length === 0 ? <Empty>Escolha pelo menos um cenário.</Empty> : (
          <ResponsiveContainer width="100%" height={360}>
            <LineChart data={chart} margin={{ top: 16, right: 16, bottom: 0, left: 8 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="month" ticks={yearTicks(months)} tickFormatter={yearTick} tickLine={false} />
              <YAxis tickFormatter={moneyTick} tickLine={false} axisLine={false} width={64} />
              <Tooltip content={monthTooltip(false)} />
              {shown.length > 1 && <Legend itemSorter={null} />}
              {shown.map((s) => (
                <Line key={s.scenario.id} type="monotone" dataKey={s.scenario.id} name={s.scenario.name} stroke={s.color} strokeWidth={2} dot={false} isAnimationActive={false} />
              ))}
              <ReferenceLine x={todayOnChart} stroke="var(--muted)" strokeDasharray="4 4" label={{ value: 'Hoje', position: 'insideTopRight', fill: 'var(--muted)', fontSize: 12 }} />
            </LineChart>
          </ResponsiveContainer>
        )}
      </Card>

      <Card title="Marcos" hint={`${metric.label} em cada cenário, a contar de ${monthLabel(reference)}.`}>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Cenário</th>
                {marks.map((mark) => <th key={mark.month} className="num">{mark.years === 0 ? 'Agora' : `Daqui a ${mark.years} anos`}</th>)}
              </tr>
            </thead>
            <tbody>
              {scenarios.map((s) => (
                <tr key={s.scenario.id}>
                  <td><span className="dot" style={{ background: s.color }} /> {s.scenario.name}</td>
                  {marks.map((mark) => {
                    const value = valueAt(s.results, mark.month);
                    const baseValue = valueAt(base.results, mark.month);
                    const difference = value !== null && baseValue !== null && s !== base ? value - baseValue : null;
                    return (
                      <td key={mark.month} className="num">
                        {value === null ? '' : money(value)}
                        {difference !== null && Math.abs(difference) >= 0.5 && <div className="muted-text">{signedMoney(difference)} face ao base</div>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Ano a ano" actions={
        <Field label="Cenário">
          <select value={tableScenario} onChange={(event) => setTableScenario(event.target.value)}>
            {data.scenarios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
      }>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Ano</th><th />
                <th className="num">Rendimento</th><th className="num">Despesas</th><th className="num">Investido</th>
                <th className="num">Sobra</th><th className="num">Taxa de poupança</th>
                {data.assets.map((asset) => <th key={asset.id} className="num">{asset.name}</th>)}
                <th className="num">Património</th>
              </tr>
            </thead>
            <tbody>
              {years.map((year) => (
                <tr key={year.year}>
                  <td>{year.year}</td>
                  <td>
                    {year.closedMonths === year.months && year.months === 12 && <span className="badge good">Real</span>}
                    {year.closedMonths === 0 && <span className="badge">Previsão</span>}
                    {year.closedMonths > 0 && !(year.closedMonths === year.months && year.months === 12) && (
                      <span className="badge accent">{year.closedMonths} de {year.months} meses reais</span>
                    )}
                  </td>
                  <td className="num">{money(year.income)}</td>
                  <td className="num">{money(year.expenses)}</td>
                  <td className="num">{money(year.invested)}</td>
                  <td className="num">{signedMoney(year.remaining)}</td>
                  <td className="num">{percent(year.savingsRate)}</td>
                  {data.assets.map((asset) => <td key={asset.id} className="num">{money(year.balances[asset.id] ?? 0)}</td>)}
                  <td className="num"><strong>{money(year.netWorth)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
