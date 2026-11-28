import { useState } from 'react';
import {
  Bar, BarChart, CartesianGrid, Cell, ComposedChart, LabelList, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import {
  againstYearBefore, incomeSplit, monthsCovered, paidInAgainstBalance, planGaps, savingsSeries, spendingPattern, worthBridge,
} from '../../domain/insights';
import type { Month } from '../../domain/month';
import { moneyTick, monthTick, monthTooltip } from '../components/charts';
import { Card, Empty, Field, Segmented, Stat } from '../components/ui';
import { money, monthLabel, monthShort, percent, signedMoney } from '../format';
import { categoryName, chartColor, useRemembered } from '../helpers';
import { useData } from '../store';

const PERIODS = ['12', '24', '36', 'all'] as const;
const periodLabel = (value: string): string => (value === 'all' ? 'Tudo' : `${value} meses`);

// Warm marks what costs more or takes away, cool the opposite. Neither is a status colour.
const WARM = 'var(--chart-2)';
const COOL = 'var(--chart-1)';

const oneDecimal = new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const percentText = (value: unknown): string => (typeof value === 'number' ? percent(value) : '');
const signedPercent = (value: number): string => (value > 0 ? '+' : '') + percent(value, 0);
const monthsText = (value: unknown): string => (typeof value === 'number' ? `${oneDecimal.format(value)} meses` : '');

const SPLIT = [
  { key: 'needs', name: 'Necessidades', color: chartColor(0) },
  { key: 'wants', name: 'Desejos', color: chartColor(1) },
  { key: 'extras', name: 'Extras', color: chartColor(2) },
  { key: 'other', name: 'Sem grupo', color: chartColor(4) },
  { key: 'invested', name: 'Investimento', color: chartColor(3) },
  { key: 'remaining', name: 'Sobra', color: chartColor(5) },
] as const;

interface Row {
  name: string;
  value: number;
  /** Label and value pairs shown when the pointer is over the bar. */
  lines: Array<[string, string]>;
}

function rowTooltip(raw: unknown) {
  const { active, payload } = raw as { active?: boolean; payload?: ReadonlyArray<{ payload?: Row }> };
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return (
    <div className="chart-tooltip">
      <strong>{row.name}</strong>
      {row.lines.map(([label, value]) => <div key={label}><span>{label}</span><span>{value}</span></div>)}
    </div>
  );
}

/** One horizontal bar per row, growing right when positive and left when negative, largest first. */
function DivergingBars({ rows }: { rows: Row[] }) {
  const sorted = [...rows].sort((a, b) => b.value - a.value);
  return (
    <ResponsiveContainer width="100%" height={sorted.length * 34 + 48}>
      <BarChart data={sorted} layout="vertical" margin={{ top: 4, right: 24, bottom: 0, left: 8 }}>
        <CartesianGrid horizontal={false} />
        <XAxis type="number" tickFormatter={moneyTick} tickLine={false} />
        <YAxis type="category" dataKey="name" width={170} tickLine={false} axisLine={false} />
        <Tooltip content={rowTooltip} cursor={{ fill: 'var(--surface-2)' }} />
        <ReferenceLine x={0} stroke="var(--muted)" />
        <Bar dataKey="value" radius={4} maxBarSize={18} isAnimationActive={false}>
          {sorted.map((row) => <Cell key={row.name} fill={row.value > 0 ? WARM : COOL} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function heatStyle(ratio: number | null): { background: string } | undefined {
  if (ratio === null || Math.abs(ratio) < 0.05) return undefined;
  const strength = Math.round(Math.min(1, Math.abs(ratio)) * 55);
  return { background: `color-mix(in srgb, ${ratio > 0 ? WARM : COOL} ${strength}%, var(--surface))` };
}

/** Charts that look for patterns in the closed months: rates, shares, seasonality and what moved net worth. */
export function AnalysisScreen() {
  const { data, projection, baseScenarioId } = useData();
  const [period, setPeriod] = useRemembered('finplan.analysis.period', PERIODS, '12');
  const [assetChoice, setAssetChoice] = useState('all');
  const results = projection(baseScenarioId);
  const closed = results.filter((r) => r.status === 'closed');

  if (closed.length === 0) {
    return (
      <>
        <header className="page-header"><div><h1>Análise</h1><p>Ainda não há meses fechados.</p></div></header>
        <Card><Empty>A análise parte dos meses fechados. Feche o primeiro mês para ver os gráficos.</Empty></Card>
      </>
    );
  }

  const shown = period === 'all' ? closed : closed.slice(-Number(period));
  const from = shown[0]!.month;
  const to = shown.at(-1)!.month;
  const inPeriod = <T extends { month: Month }>(list: T[]): T[] => list.filter((point) => point.month >= from);
  const name = (id: string) => categoryName(data, id);

  const savings = inPeriod(savingsSeries(results));
  const periodIncome = shown.reduce((total, r) => total + r.income, 0);
  const periodSaved = shown.reduce((total, r) => total + r.remaining + r.invested, 0);
  const periodCapital = shown.reduce((total, r) => total + Object.values(r.debts).reduce((sum, debt) => sum + debt.capital + debt.extra, 0), 0);
  const split = inPeriod(incomeSplit(data, results));
  const splitIncome = split.reduce((total, s) => total + s.income, 0);
  const splitKeys = SPLIT.filter((part) => part.key !== 'other' || split.some((s) => Math.abs(s.other) > 0.0005));
  const pattern = spendingPattern(data, shown);
  const yearBefore = againstYearBefore(data, results, shown.map((r) => r.month));
  const gaps = planGaps(data, shown);
  const bridge = worthBridge(results, from, to);
  const cover = inPeriod(monthsCovered(data, results));
  const emergency = (data.goals ?? []).find((goal) => goal.kind === 'emergency')?.months;

  const investments = data.assets.filter((a) => a.kind === 'investment');
  const chosen = investments.some((a) => a.id === assetChoice) ? [assetChoice] : investments.map((a) => a.id);
  const paidIn = inPeriod(paidInAgainstBalance(data, results, chosen)).map((p) => ({ month: p.month, Saldo: p.balance, 'Dinheiro posto': p.paidIn, Ganho: p.gain }));
  const paidInLast = paidIn.at(-1);

  const financialName = (data.loans ?? []).length > 0 ? 'Património financeiro' : 'Património';
  const bridgeRows = bridge && [
    { name: monthShort(bridge.from), value: bridge.start, range: [0, bridge.start], total: true },
    { name: 'Poupado', value: bridge.saved, range: [bridge.start, bridge.start + bridge.saved], total: false },
    { name: 'Ganhos dos investimentos', value: bridge.gains, range: [bridge.start + bridge.saved, bridge.start + bridge.saved + bridge.gains], total: false },
    { name: 'Por explicar', value: bridge.unexplained, range: [bridge.end - bridge.unexplained, bridge.end], total: false },
    { name: monthShort(bridge.to), value: bridge.end, range: [0, bridge.end], total: true },
  ].map((row) => ({
    ...row,
    label: row.total ? money(row.value) : signedMoney(row.value),
    lines: [[row.total ? financialName : 'Variação', row.total ? money(row.value) : signedMoney(row.value)]] as Row['lines'],
  }));

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Análise</h1>
          <p>Padrões nos meses fechados, de {monthLabel(from)} a {monthLabel(to)}.</p>
        </div>
        <Field label="Período" group>
          <Segmented label="Período" value={period} onChange={setPeriod}
            options={PERIODS.map((value) => ({ value, label: periodLabel(value), disabled: value !== 'all' && value !== '12' && closed.length <= Number(value) - 12 }))} />
        </Field>
      </header>

      <Card title="Taxa de poupança" hint="Parte do rendimento de cada mês que sobrou na conta ou foi investida. A linha junta os últimos 12 meses e mostra a tendência sem o ruído de cada mês.">
        {periodCapital > 0 && periodIncome > 0 && (
          <div className="stats">
            <Stat label="Taxa de poupança do período" value={percent(periodSaved / periodIncome)} detail="Sobra e investimento" />
            <Stat label="Com o capital do crédito" value={percent((periodSaved + periodCapital) / periodIncome)} detail={`${money(periodCapital)} de dívida abatida no período`} />
          </div>
        )}
        <ResponsiveContainer width="100%" height={280}>
          <ComposedChart data={savings} margin={{ top: 8, right: 16, bottom: 0, left: 8 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="month" tickFormatter={monthTick} tickLine={false} minTickGap={12} />
            <YAxis tickFormatter={(value: number) => percent(value, 0)} tickLine={false} axisLine={false} width={56} />
            <Tooltip content={monthTooltip(false, percentText)} cursor={{ fill: 'var(--surface-2)' }} />
            <Legend itemSorter={null} />
            <ReferenceLine y={0} stroke="var(--muted)" />
            <Bar dataKey="rate" name="Taxa do mês" fill={chartColor(0)} radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />
            <Line type="linear" dataKey="rolling" name="Últimos 12 meses" stroke="var(--text)" strokeWidth={2} dot={false} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </Card>

      <Card title="Para onde vai o rendimento" hint="Cada barra é o rendimento de um mês, repartido em percentagem. Uma sobra abaixo de zero quer dizer que o mês gastou e investiu mais do que recebeu.">
        {splitIncome > 0 && (
          <div className="stats">
            {splitKeys.map((part) => (
              <Stat key={part.key} label={part.name} value={percent(split.reduce((total, s) => total + s[part.key] * s.income, 0) / splitIncome)} detail="Média do período" />
            ))}
          </div>
        )}
        <ResponsiveContainer width="100%" height={300}>
          <BarChart data={split} stackOffset="sign" margin={{ top: 8, right: 16, bottom: 0, left: 8 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="month" tickFormatter={monthTick} tickLine={false} minTickGap={12} />
            <YAxis tickFormatter={(value: number) => percent(value, 0)} tickLine={false} axisLine={false} width={56} />
            <Tooltip content={monthTooltip(false, percentText)} cursor={{ fill: 'var(--surface-2)' }} />
            <Legend itemSorter={null} />
            <ReferenceLine y={0} stroke="var(--muted)" />
            {splitKeys.map((part) => (
              <Bar key={part.key} dataKey={part.key} name={part.name} stackId="income" fill={part.color} stroke="var(--surface)" strokeWidth={1} maxBarSize={28} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </Card>

      <Card title="Despesas contra a média de cada categoria" hint="Cada célula compara o mês com a média da própria categoria no período. Quanto mais forte a cor, mais longe da média: mostra meses fora do normal e despesas que voltam sempre na mesma altura do ano.">
        {pattern.length === 0 ? <Empty>Não há despesas neste período.</Empty> : (
          <>
            <div className="heat-legend">
              <span><span className="swatch" style={{ background: `color-mix(in srgb, ${COOL} 55%, var(--surface))` }} /> Abaixo da média</span>
              <span><span className="swatch" /> Na média</span>
              <span><span className="swatch" style={{ background: `color-mix(in srgb, ${WARM} 55%, var(--surface))` }} /> Acima da média</span>
            </div>
            <div className="sheet-scroll">
              <table className="sheet heat">
                <thead>
                  <tr>
                    <th className="label">Categoria</th>
                    {shown.map((r) => <th key={r.month}><a href={`#/mes/${r.month}`}>{monthTick(r.month)}</a></th>)}
                    <th>Média</th>
                  </tr>
                </thead>
                <tbody>
                  {pattern.map((row) => (
                    <tr key={row.categoryId}>
                      <td className="label">{name(row.categoryId)}</td>
                      {row.cells.map((cell) => (
                        <td key={cell.month} style={heatStyle(cell.ratio)}
                          title={`${name(row.categoryId)}, ${monthLabel(cell.month)}: ${money(cell.amount)}${cell.ratio === null ? '' : ` (${signedPercent(cell.ratio)} face à média)`}`}>
                          {money(cell.amount)}
                        </td>
                      ))}
                      <td className="average">{money(row.average)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      <Card title="Face ao ano anterior" hint={yearBefore.months === 0
        ? 'Compara cada mês com o mesmo mês do ano anterior.'
        : `Despesas de ${yearBefore.months} ${yearBefore.months === 1 ? 'mês' : 'meses'} do período contra os mesmos meses um ano antes. Para a direita, a categoria custou mais.`}>
        {yearBefore.months === 0 ? <Empty>Ainda não há meses fechados com o mesmo mês do ano anterior também fechado.</Empty> : (
          <DivergingBars rows={yearBefore.categories.map((c) => ({
            name: name(c.categoryId),
            value: c.change,
            lines: [['Período', money(c.current)], ['Um ano antes', money(c.previous)], ['Diferença', signedMoney(c.change)], ...(c.previous > 0 ? [['Variação', signedPercent(c.change / c.previous)] as [string, string]] : [])],
          }))} />
        )}
      </Card>

      <Card title="Plano contra real" hint={gaps.months === 0
        ? 'Soma, por categoria, a diferença entre o que foi gasto e o plano guardado ao fechar cada mês.'
        : `Diferença acumulada em ${gaps.months} ${gaps.months === 1 ? 'mês' : 'meses'} com plano guardado. Para a direita, a categoria gastou mais do que o plano.`}>
        {gaps.months === 0 ? <Empty>Nenhum mês deste período guardou o plano. O plano fica guardado quando um mês é fechado na aplicação, por isso este gráfico começa a encher no próximo fecho.</Empty> : (
          <DivergingBars rows={gaps.categories.map((c) => ({
            name: name(c.categoryId),
            value: c.gap,
            lines: [['Plano', money(c.planned)], ['Real', money(c.actual)], ['Diferença', signedMoney(c.gap)], ['Meses acima do plano', `${c.monthsOver} de ${gaps.months}`]],
          }))} />
        )}
      </Card>

      <Card title={`O que mexeu no ${financialName.toLowerCase()}`} hint="Das contas e investimentos no início do período aos do fim: o que foi poupado (rendimento menos despesas), o que os investimentos ganharam ou perderam, e o que os registos não explicam. A casa e a dívida ficam de fora.">
        {!bridgeRows ? <Empty>É preciso pelo menos dois meses fechados.</Empty> : (
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={bridgeRows} margin={{ top: 24, right: 16, bottom: 0, left: 8 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="name" tickLine={false} interval={0} />
              <YAxis tickFormatter={moneyTick} tickLine={false} axisLine={false} width={64} />
              <Tooltip content={rowTooltip} cursor={{ fill: 'var(--surface-2)' }} />
              <Bar dataKey="range" radius={4} maxBarSize={72} isAnimationActive={false}>
                {bridgeRows.map((row) => <Cell key={row.name} fill={row.total ? 'var(--muted)' : row.value < 0 ? WARM : COOL} />)}
                <LabelList dataKey="label" position="top" fill="var(--text)" fontSize={12} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </Card>

      {investments.length > 0 && (
        <Card title="Dinheiro posto contra saldo" hint="A distância entre as duas linhas é o que os investimentos renderam. O primeiro saldo registado conta como dinheiro posto, porque não se sabe quanto dele já era ganho."
          actions={investments.length > 1 && (
            <Segmented label="Investimento" value={chosen.length === 1 ? chosen[0]! : 'all'} onChange={setAssetChoice}
              options={[{ value: 'all', label: 'Todos' }, ...investments.map((a) => ({ value: a.id, label: a.name }))]} />
          )}>
          {paidInLast && (
            <div className="stats">
              <Stat label="Saldo" value={money(paidInLast.Saldo)} detail={monthLabel(paidInLast.month)} />
              <Stat label="Dinheiro posto" value={money(paidInLast['Dinheiro posto'])} detail="Primeiro saldo e reforços" />
              <Stat label="Ganho" value={signedMoney(paidInLast.Ganho)} detail={paidInLast.Saldo > 0 ? `${percent(paidInLast.Ganho / paidInLast.Saldo)} do saldo` : undefined} />
            </div>
          )}
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={paidIn} margin={{ top: 8, right: 16, bottom: 0, left: 8 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="month" tickFormatter={monthTick} tickLine={false} minTickGap={12} />
              <YAxis tickFormatter={moneyTick} tickLine={false} axisLine={false} width={64} />
              <Tooltip content={monthTooltip(false)} />
              <Legend itemSorter={null} />
              <Line type="linear" dataKey="Saldo" stroke={chartColor(0)} strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line type="linear" dataKey="Dinheiro posto" stroke={chartColor(1)} strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line dataKey="Ganho" stroke="transparent" legendType="none" dot={false} activeDot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </Card>
      )}

      <Card title="Meses de despesas cobertos pela conta" hint="Saldo da conta no fim de cada mês a dividir pela despesa média dos 12 meses anteriores: durante quantos meses a conta pagava as despesas sem rendimento.">
        <ResponsiveContainer width="100%" height={260}>
          <LineChart data={cover} margin={{ top: 16, right: 16, bottom: 0, left: 8 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="month" tickFormatter={monthTick} tickLine={false} minTickGap={12} />
            <YAxis tickFormatter={(value: number) => String(value)} tickLine={false} axisLine={false} width={40} />
            <Tooltip content={monthTooltip(false, monthsText)} />
            <Line type="linear" dataKey="months" name="Meses cobertos" stroke={chartColor(0)} strokeWidth={2} dot={false} isAnimationActive={false} />
            {emergency !== undefined && (
              <ReferenceLine y={emergency} stroke="var(--muted)" strokeDasharray="4 4" label={{ value: `Objetivo: ${emergency} meses`, position: 'insideTopRight', fill: 'var(--muted)', fontSize: 12 }} />
            )}
          </LineChart>
        </ResponsiveContainer>
      </Card>
    </>
  );
}
