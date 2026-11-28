import { useState } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { inRealTerms, projectVariant, type Adjustment } from '../../domain/analysis';
import { lastClosedMonth, nextMonthToClose, summarizeYears, worthWithHome, type MonthResult } from '../../domain/engine';
import { paidInAgainstBalance } from '../../domain/insights';
import { addMonths, yearOf, type Month } from '../../domain/month';
import { monthTooltip, moneyTick, yearTick } from '../components/charts';
import { Card, Empty, Field, NumberInput, Segmented } from '../components/ui';
import { money, monthLabel, percent, signedMoney } from '../format';
import { chartColor, currentMonth } from '../helpers';
import { useData } from '../store';

interface Metric {
  id: string;
  label: string;
  pick: (result: MonthResult) => number;
  /** Whether the return of the investments moves it. */
  returns: boolean;
  /** The investment it follows, to draw the capital put in next to its balance. */
  investmentId?: string;
  /** Shown as the total of each calendar year instead of the value at its last month. */
  yearly?: boolean;
}

export function Projection() {
  const { data, projection, baseScenarioId } = useData();
  const metrics: Metric[] = [
    { id: 'netWorth', label: 'Património', pick: worthWithHome, returns: true },
    ...data.assets.map((asset) => ({ id: `asset:${asset.id}`, label: asset.name, pick: (r: MonthResult) => r.balances[asset.id] ?? 0, returns: asset.kind === 'investment', investmentId: asset.kind === 'investment' ? asset.id : undefined })),
    { id: 'income', label: 'Rendimento anual', pick: (r) => r.income, returns: false, yearly: true },
    { id: 'expenses', label: 'Despesas anuais', pick: (r) => r.expenses, returns: false, yearly: true },
    { id: 'remaining', label: 'Sobra anual', pick: (r) => r.remaining, returns: false, yearly: true },
    ...((data.loans ?? []).length > 0 ? [{ id: 'debt', label: 'Dívida', pick: (r: MonthResult) => r.debt, returns: false }] : []),
  ];
  const [metricId, setMetricId] = useState('netWorth');
  const [hidden, setHidden] = useState<string[]>([]);
  const [tableScenario, setTableScenario] = useState(baseScenarioId);
  const [terms, setTerms] = useState<'nominal' | 'real'>('nominal');
  const [range, setRange] = useState<'off' | 'on'>('off');
  const [points, setPoints] = useState<number | undefined>(0.02);
  const metric = metrics.find((m) => m.id === metricId) ?? metrics[0]!;

  const lastClosed = lastClosedMonth(data);
  const today = currentMonth();
  const inflation = data.settings.inflation;
  const real = terms === 'real' && inflation !== undefined;
  const byYear = data.settings.inflationByYear ?? {};
  const ownYears = Object.keys(byYear).sort();
  const view = (results: MonthResult[]) => (real ? inRealTerms(results, lastClosed ?? today, inflation, byYear) : results);

  const scenarios = data.scenarios.map((scenario, index) => ({ scenario, color: chartColor(index), results: view(projection(scenario.id)) }));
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
  const from: Month = nextMonthToClose(data) ?? months[0]!;
  const variant = (scenarioId: string, adjustment: Adjustment) => view(projectVariant(data, scenarioId, from, adjustment));

  // The range belongs to one scenario: the first one on the chart.
  const ranged = range === 'on' && metric.returns && points !== undefined && points > 0 ? shown[0] : undefined;
  const low = ranged ? new Map(variant(ranged.scenario.id, { returns: -points! }).map((r) => [r.month, r])) : null;
  const high = ranged ? new Map(variant(ranged.scenario.id, { returns: points! }).map((r) => [r.month, r])) : null;
  const rangeAt = (month: Month): [number, number] | null => {
    const bottom = low?.get(month);
    const top = high?.get(month);
    return bottom && top && month >= from ? [metric.pick(bottom), metric.pick(top)] : null;
  };
  const rangeName = `Intervalo de ${ranged?.scenario.name ?? ''}`;

  // Capital put into the chosen investment, per scenario: first recorded balance plus every contribution.
  const investmentId = metric.investmentId;
  const paidIn = new Map(scenarios.map((s) => [s.scenario.id, new Map(
    investmentId ? paidInAgainstBalance(data, s.results, [investmentId], true).map((p) => [p.month, p.paidIn] as const) : [],
  )]));
  const paidInKey = (scenarioId: string) => `paid:${scenarioId}`;

  // A yearly metric shows, on every month, the total of that calendar year.
  const valuesOf = (results: MonthResult[]): Map<Month, number> => {
    if (!metric.yearly) return new Map(results.map((r) => [r.month, metric.pick(r)]));
    const totals = new Map<number, { sum: number; months: number }>();
    for (const r of results) {
      const total = totals.get(yearOf(r.month)) ?? { sum: 0, months: 0 };
      totals.set(yearOf(r.month), { sum: total.sum + metric.pick(r), months: total.months + 1 });
    }
    // A year with months missing would look like a drop, so it is left out.
    return new Map(results.filter((r) => totals.get(yearOf(r.month))!.months === 12).map((r) => [r.month, totals.get(yearOf(r.month))!.sum]));
  };
  const values = new Map(scenarios.map((s) => [s.scenario.id, valuesOf(s.results)]));
  // One point per year, at its last month: the balance at that moment, or the total of the year.
  const yearEnds = months.filter((month, index) => index === months.length - 1 || yearOf(months[index + 1]!) !== yearOf(month));
  const tickStep = Math.max(1, Math.ceil(yearEnds.length / 10));
  const chart = yearEnds.map((month) => {
    const point: Record<string, number | string | [number, number]> = { month };
    const band = rangeAt(month);
    if (band) point.range = band;
    for (const s of shown) {
      const value = values.get(s.scenario.id)?.get(month);
      if (value !== undefined) point[s.scenario.id] = value;
      const paid = paidIn.get(s.scenario.id)?.get(month);
      if (paid !== undefined) point[paidInKey(s.scenario.id)] = paid;
    }
    return point;
  });

  const reference: Month = lastClosed ?? months[0]!;
  const todayOnChart = yearEnds.find((month) => yearOf(month) === yearOf(months.includes(today) ? today : reference));
  const marks = [0, 5, 10, 15, 20, 25, 30]
    .map((years) => ({ years, month: addMonths(reference, years * 12) }))
    .filter((mark) => months.includes(mark.month));
  const valueAt = (results: MonthResult[], month: Month, pick = metric.pick) => {
    const result = results.find((r) => r.month === month);
    return result ? pick(result) : null;
  };

  const tableResults = (scenarios.find((s) => s.scenario.id === tableScenario) ?? base).results;
  const years = summarizeYears(tableResults);

  // "What if": each line changes one thing in the base scenario from the next month to close on.
  const firstForecast = base.results.find((r) => r.month === from);
  const largestExpense = data.categories
    .filter((c) => c.kind === 'expense' && !c.archived)
    .map((category) => ({ category, amount: firstForecast?.budget[category.id] ?? 0 }))
    .sort((a, b) => b.amount - a.amount)[0];
  const investmentCategories = data.categories.filter((c) => c.kind === 'investment' && !c.archived && c.assetId !== undefined);
  const whatIf: { label: string; adjustment: Adjustment }[] = [
    { label: 'Investimentos a render mais 1 ponto por ano', adjustment: { returns: 0.01 } },
    { label: 'Investimentos a render menos 1 ponto por ano', adjustment: { returns: -0.01 } },
    { label: 'Despesas a crescer mais 1 ponto por ano', adjustment: { expenseGrowth: 0.01 } },
    { label: 'Rendimentos a crescer mais 1 ponto por ano', adjustment: { incomeGrowth: 0.01 } },
    ...(largestExpense && largestExpense.amount >= 100
      ? [{ label: `Gastar menos 100 € por mês em ${largestExpense.category.name}`, adjustment: { extra: [{ categoryId: largestExpense.category.id, amount: -100 }] } }]
      : []),
    ...investmentCategories.map((category) => ({
      label: `Investir mais 100 € por mês em ${category.name}`,
      adjustment: { extra: [{ categoryId: category.id, amount: 100 }] },
    })),
  ];
  const futureMarks = marks.filter((mark) => mark.years > 0);
  const netWorth = worthWithHome;
  const termsHint = real
    ? `Valores futuros em euros de ${monthLabel(lastClosed ?? today)}, com inflação de ${percent(inflation, 2)} por ano${ownYears.map((year) => `, ${percent(byYear[year]!, 2)} em ${year}`).join('')}.`
    : 'Valores nominais, sem descontar a inflação.';
  const pointHint = metric.yearly ? '' : ' Cada ponto é o valor no fim do ano.';
  const yearlyHint = ' Cada ano mostra o seu total, de Janeiro a Dezembro: os meses fechados mais a previsão dos restantes. Um ano sem os doze meses fica de fora.';
  const investedHint = ' A tracejado, o capital investido: o primeiro saldo registado mais tudo o que lá foi posto desde então.';

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Projeção</h1>
          <p>Até {monthLabel(data.settings.horizon)}. Os meses fechados são iguais em todos os cenários.</p>
        </div>
        <div className="toolbar">
          <Field label="Valores" group>
            <Segmented label="Valores" value={real ? 'real' : 'nominal'} onChange={setTerms}
              options={[{ value: 'nominal', label: 'Nominais' }, { value: 'real', label: 'Euros de hoje', disabled: inflation === undefined }]} />
          </Field>
          <Field label="Indicador">
            <select value={metric.id} onChange={(event) => setMetricId(event.target.value)}>
              {metrics.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </Field>
        </div>
      </header>
      {inflation === undefined && <p className="hint" style={{ marginTop: -12, marginBottom: 16 }}>Para ver em euros de hoje, defina a inflação no ecrã Dados.</p>}

      <Card title={metric.label} hint={termsHint + pointHint + (metric.investmentId ? investedHint : '') + (metric.yearly ? yearlyHint : '')} actions={scenarios.length > 1 &&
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
        {shown.length === 0 ? <div className="chart-empty"><Empty>Escolha pelo menos um cenário.</Empty></div> : (
          <ResponsiveContainer width="100%" height={360}>
            <ComposedChart data={chart} margin={{ top: 16, right: 16, bottom: 0, left: 8 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="month" ticks={yearEnds.filter((_, index) => index % tickStep === 0)} tickFormatter={yearTick} tickLine={false} />
              <YAxis tickFormatter={moneyTick} tickLine={false} axisLine={false} width={64} />
              <Tooltip content={monthTooltip(false, undefined, metric.yearly ? yearTick : monthLabel)} />
              {ranged && <Area type="monotone" dataKey="range" name={rangeName} stroke="none" fill={ranged.color} fillOpacity={0.18} isAnimationActive={false} activeDot={false} />}
              {shown.map((s) => (
                <Line key={s.scenario.id} type={metric.yearly ? 'linear' : 'monotone'} dataKey={s.scenario.id} name={s.scenario.name} stroke={s.color} strokeWidth={2} dot={false} isAnimationActive={false} />
              ))}
              {investmentId && shown.map((s) => (
                <Line key={paidInKey(s.scenario.id)} type="linear" dataKey={paidInKey(s.scenario.id)} name={scenarios.length > 1 ? `Capital investido em ${s.scenario.name}` : 'Capital investido'}
                  stroke={s.color} strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
              ))}
              {todayOnChart && <ReferenceLine x={todayOnChart} stroke="var(--muted)" strokeDasharray="4 4" label={{ value: 'Hoje', position: 'insideTopRight', fill: 'var(--muted)', fontSize: 12 }} />}
            </ComposedChart>
          </ResponsiveContainer>
        )}
        {metric.returns && (
          <div className="form-row" style={{ marginTop: 12 }}>
            <Field label="Intervalo do rendimento dos investimentos" group>
              <Segmented label="Intervalo do rendimento" value={range} onChange={setRange} options={[{ value: 'off', label: 'Esconder' }, { value: 'on', label: 'Mostrar' }]} />
            </Field>
            {range === 'on' && (
              <Field label="Pontos acima e abaixo da taxa anual">
                <NumberInput label="Pontos acima e abaixo" width="narrow" scale={100} suffix="pontos" value={points} onChange={setPoints} />
              </Field>
            )}
          </div>
        )}
      </Card>

      <Card title="Marcos" hint={`${metric.label} em cada cenário, a contar de ${monthLabel(reference)}.`}>
        <div className="table-scroll">
          <table className="even">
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
                    const value = values.get(s.scenario.id)?.get(mark.month) ?? null;
                    const baseValue = values.get(base.scenario.id)?.get(mark.month) ?? null;
                    const difference = value !== null && baseValue !== null && s !== base ? value - baseValue : null;
                    const paid = paidIn.get(s.scenario.id)?.get(mark.month);
                    const band = s === ranged && mark.years > 0 ? rangeAt(mark.month) : null;
                    return (
                      <td key={mark.month} className="num">
                        {value === null ? '' : money(value)}
                        {difference !== null && Math.abs(difference) >= 0.5 && <div className="muted-text">{signedMoney(difference)} face ao base</div>}
                        {paid !== undefined && value !== null && <>
                          <div className="muted-text">{money(paid)} investidos</div>
                          <div className="muted-text">{signedMoney(value - paid)} de ganho</div>
                        </>}
                        {band && <div className="muted-text">{money(band[0])} a {money(band[1])}</div>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {futureMarks.length > 0 && (
        <Card title="E se" hint={`Quanto muda o património do cenário ${base.scenario.name} se uma única coisa for diferente a partir de ${monthLabel(from)}. Nada disto altera os pressupostos.`}>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Alteração</th>
                  {futureMarks.map((mark) => <th key={mark.month} className="num">Daqui a {mark.years} anos</th>)}
                </tr>
              </thead>
              <tbody>
                {whatIf.map((item) => {
                  const results = variant(base.scenario.id, item.adjustment);
                  return (
                    <tr key={item.label}>
                      <td>{item.label}</td>
                      {futureMarks.map((mark) => {
                        const value = valueAt(results, mark.month, netWorth);
                        const baseValue = valueAt(base.results, mark.month, netWorth);
                        const difference = value !== null && baseValue !== null ? value - baseValue : null;
                        return (
                          <td key={mark.month} className={`num ${difference === null || Math.abs(difference) < 0.5 ? '' : difference > 0 ? 'good-text' : 'bad-text'}`}>
                            {difference === null ? '' : signedMoney(difference)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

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
                  <td className="num"><strong>{money(year.worth)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
