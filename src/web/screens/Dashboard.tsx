import { useState } from 'react';
import { mdiCalendarCheckOutline } from '@mdi/js';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { goalStatus, monthsWaiting } from '../../domain/analysis';
import { lastClosedMonth, nextMonthToClose, worthWithHome } from '../../domain/engine';
import { monthTooltip, moneyTick, yearTick, yearTicks } from '../components/charts';
import { addMonths } from '../../domain/month';
import { Button, Card, Empty, Field, Segmented, Stat } from '../components/ui';
import { money, monthLabel, monthShort, percent, signedMoney } from '../format';
import { chartColor, currentMonth, goTo, GROUP_LABELS, useRemembered } from '../helpers';
import { useData } from '../store';
import { GoalProgress } from './GoalsScreen';

const BACK = ['1', '3', 'all'] as const;
const AHEAD = ['1', '5', '10', 'all'] as const;
const years = (value: string): string => (value === 'all' ? 'Tudo' : value === '1' ? '1 ano' : `${value} anos`);

export function Dashboard() {
  const { data, projection, baseScenarioId } = useData();
  const [chosen, setChosen] = useState(baseScenarioId);
  const scenario = data.scenarios.find((s) => s.id === chosen) ?? data.scenarios[0]!;
  const results = projection(scenario.id);
  const lastMonth = lastClosedMonth(data);
  const next = nextMonthToClose(data);
  const [back, setBack] = useRemembered('finplan.worth.back', BACK, '1');
  const [ahead, setAhead] = useRemembered('finplan.worth.ahead', AHEAD, '5');

  if (!lastMonth) {
    return (
      <>
        <header className="page-header"><div><h1>Painel</h1><p>Ainda não há meses fechados.</p></div></header>
        <Card>
          <Empty>Crie as categorias no ecrã Dados e depois feche o primeiro mês para começar o histórico.</Empty>
          <div className="toolbar">
            <Button variant="primary" onClick={() => goTo(`mes/${currentMonth()}`)}>Fechar o primeiro mês</Button>
            <Button onClick={() => goTo('dados')}>Abrir Dados</Button>
          </div>
        </Card>
      </>
    );
  }

  const closed = results.filter((r) => r.status === 'closed');
  const last = closed.at(-1)!;
  const yearBefore = closed.at(-13);
  const recent = closed.slice(-12);
  const sum = (pick: (r: (typeof recent)[number]) => number) => recent.reduce((total, r) => total + pick(r), 0);
  const recentIncome = sum((r) => r.income);
  const savingsRate = recentIncome !== 0 ? (sum((r) => r.remaining) + sum((r) => r.invested)) / recentIncome : null;

  const today = currentMonth();
  const todayOnChart = results.some((r) => r.month === today) ? today : lastMonth;
  const from = back === 'all' ? '' : addMonths(todayOnChart, -12 * Number(back));
  const until = ahead === 'all' ? '9999-12' : addMonths(todayOnChart, 12 * Number(ahead));
  const worth = results.filter((r) => r.month >= from && r.month <= until).map((r) => ({
    month: r.month, ...r.balances, netWorth: worthWithHome(r),
    ...(r.property > 0 || r.debt > 0 ? { home: r.property - r.debt } : {}),
  }));
  const hasHome = worth.some((w) => 'home' in w);
  const flows = recent.map((r) => ({ month: r.month, Rendimento: r.income, Despesas: r.expenses, Investido: r.invested }));

  const expenseCategories = data.categories.filter((c) => c.kind === 'expense');
  const rows = expenseCategories
    .map((category) => {
      const average = recent.reduce((total, r) => total + (r.amounts[category.id] ?? 0), 0) / recent.length;
      return { category, value: last.amounts[category.id] ?? 0, average };
    })
    .filter((row) => !(row.category.archived && row.value === 0 && Math.abs(row.average) < 0.005));
  const totalAverage = sum((r) => r.expenses) / recent.length;
  const plan = last.planned;
  const plannedTotal = plan ? expenseCategories.reduce((total, c) => total + (plan[c.id] ?? 0), 0) : 0;
  const waiting = monthsWaiting(data, today);
  const goals = data.goals ?? [];
  const against = (difference: number) => (difference > 0.5 ? 'bad-text' : difference < -0.5 ? 'good-text' : '');

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Painel</h1>
          <p>Situação no fim de {monthLabel(lastMonth)}, o último mês fechado.</p>
        </div>
        {next && <Button variant="primary" icon={mdiCalendarCheckOutline} onClick={() => goTo(`mes/${next}`)}>Fechar {monthLabel(next)}</Button>}
      </header>

      {waiting.length > 0 && (
        <div className="notice warn">
          <span>
            {waiting.length === 1 ? `${monthLabel(waiting[0]!)} já acabou e ainda não está fechado.` : `Há ${waiting.length} meses por fechar, desde ${monthLabel(waiting[0]!)}.`}
            {' '}Até lá, o património e a projeção partem de {monthLabel(lastMonth)}.
          </span>
        </div>
      )}

      <div className="stats">
        <Stat
          label="Património"
          value={money(worthWithHome(last))}
          detail={yearBefore ? `${signedMoney(worthWithHome(last) - worthWithHome(yearBefore))} em 12 meses` : undefined}
        />
        {data.assets.map((asset) => <Stat key={asset.id} label={asset.name} value={money(last.balances[asset.id] ?? 0)} />)}
        {(data.loans ?? []).length > 0 && (
          <>
            <Stat label="Dívida" value={money(last.debt)} detail={yearBefore ? `${signedMoney(last.debt - yearBefore.debt)} em 12 meses` : undefined} />
            <Stat label="Património financeiro" value={money(last.netWorth)} detail="Contas e investimentos, sem a casa" />
          </>
        )}
        <Stat label={`Taxa de poupança (${recent.length} meses)`} value={percent(savingsRate)} detail="Sobra e investimento sobre o rendimento" />
        <Stat
          label="Diferença por explicar"
          value={last.deviation === null ? 'Sem dados' : signedMoney(last.deviation)}
          tone={last.deviation !== null && last.deviation < -0.5 ? 'bad' : undefined}
          detail={`Saldo real menos esperado, último mês. Em ${recent.length} meses: ${signedMoney(sum((r) => r.deviation ?? 0))}`}
        />
      </div>

      {goals.length > 0 && (
        <Card title="Objetivos" actions={<Button variant="quiet" onClick={() => goTo('objetivos')}>Ver objetivos</Button>}>
          {goals.map((goal) => (
            <div key={goal.id} className="goal"><GoalProgress data={data} goal={goal} status={goalStatus(data, goal, results)} /></div>
          ))}
        </Card>
      )}

      <Card title="Património" hint={`Uma linha por conta e o total a tracejado.${hasHome ? ' O capital próprio na casa é o valor dela menos a dívida, e entra no total.' : ''} Valores reais até ao último mês fechado; depois, a projeção do cenário ${scenario.name}.`}>
        <div className="toolbar" style={{ marginBottom: 8 }}>
          <Field label="Para trás" group>
            <Segmented label="Anos para trás" value={back} onChange={setBack} options={BACK.map((value) => ({ value, label: years(value) }))} />
          </Field>
          <Field label="Para a frente" group>
            <Segmented label="Anos para a frente" value={ahead} onChange={setAhead} options={AHEAD.map((value) => ({ value, label: years(value) }))} />
          </Field>
          {data.scenarios.length > 1 && (
            <Field label="Cenário">
              <select value={scenario.id} onChange={(event) => setChosen(event.target.value)}>
                {data.scenarios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
          )}
        </div>
        <ResponsiveContainer width="100%" height={320}>
          <LineChart data={worth} margin={{ top: 16, right: 16, bottom: 0, left: 8 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="month" ticks={yearTicks(worth.map((w) => w.month))} tickFormatter={yearTick} tickLine={false} />
            <YAxis tickFormatter={moneyTick} tickLine={false} axisLine={false} width={64} />
            <Tooltip content={monthTooltip(false)} />
            <Legend itemSorter={null} />
            {data.assets.map((asset, index) => (
              <Line key={asset.id} type="linear" dataKey={asset.id} name={asset.name} stroke={chartColor(index)} strokeWidth={2} dot={false} isAnimationActive={false} />
            ))}
            <Line type="linear" dataKey="netWorth" name="Património" stroke="var(--text)" strokeWidth={2} strokeDasharray="6 4" dot={false} isAnimationActive={false} />
            {hasHome && <Line type="linear" dataKey="home" name="Capital próprio na casa" stroke={chartColor(data.assets.length)} strokeWidth={2} dot={false} isAnimationActive={false} />}
            <ReferenceLine x={todayOnChart} stroke="var(--muted)" strokeDasharray="4 4" label={{ value: 'Hoje', position: 'insideTopRight', fill: 'var(--muted)', fontSize: 12 }} />
          </LineChart>
        </ResponsiveContainer>
      </Card>

      <Card title={`Últimos ${recent.length} meses`} hint="Rendimento, despesas e dinheiro investido em cada mês fechado.">
        <ResponsiveContainer width="100%" height={280}>
          <BarChart data={flows} margin={{ top: 8, right: 16, bottom: 0, left: 8 }} barGap={2}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="month" tickFormatter={(month: string) => monthShort(month).slice(0, 3)} tickLine={false} />
            <YAxis tickFormatter={moneyTick} tickLine={false} axisLine={false} width={64} />
            <Tooltip content={monthTooltip(false)} cursor={{ fill: 'var(--surface-2)' }} />
            <Legend itemSorter={null} />
            <Bar dataKey="Rendimento" fill={chartColor(0)} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="Despesas" fill={chartColor(1)} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="Investido" fill={chartColor(2)} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </Card>

      <Card title={`Despesas de ${monthLabel(lastMonth)}`} hint={`Comparadas com a média dos últimos ${recent.length} meses fechados${plan ? ' e com o plano guardado quando o mês foi fechado' : ''}.`}>
        <div className="table-scroll">
          <table>
            <thead>
              <tr><th>Categoria</th><th>Grupo</th><th className="num">Mês</th><th className="num">Média</th><th className="num">Diferença</th>{plan && <><th className="num">Plano</th><th className="num">Face ao plano</th></>}</tr>
            </thead>
            <tbody>
              {rows.map(({ category, value, average }) => (
                <tr key={category.id}>
                  <td>{category.name}</td>
                  <td className="muted-text">{category.group ? GROUP_LABELS[category.group] : ''}</td>
                  <td className="num">{money(value)}</td>
                  <td className="num">{money(average)}</td>
                  <td className={`num ${against(value - average)}`}>{signedMoney(value - average)}</td>
                  {plan && <>
                    <td className="num">{money(plan[category.id] ?? 0)}</td>
                    <td className={`num ${against(value - (plan[category.id] ?? 0))}`}>{signedMoney(value - (plan[category.id] ?? 0))}</td>
                  </>}
                </tr>
              ))}
              <tr className="total">
                <td>Total</td><td />
                <td className="num">{money(last.expenses)}</td>
                <td className="num">{money(totalAverage)}</td>
                <td className="num">{signedMoney(last.expenses - totalAverage)}</td>
                {plan && <><td className="num">{money(plannedTotal)}</td><td className="num">{signedMoney(last.expenses - plannedTotal)}</td></>}
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
