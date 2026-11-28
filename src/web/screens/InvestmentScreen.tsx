import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { paidInAgainstBalance, type PaidInPoint } from '../../domain/insights';
import { yearOf } from '../../domain/month';
import { moneyTick, monthTooltip, yearTick, yearTicks } from '../components/charts';
import { Card, Empty, Segmented, Stat } from '../components/ui';
import { money, monthLabel, percent, signedMoney } from '../format';
import { chartColor, useRemembered } from '../helpers';
import { useData } from '../store';

const share = (point: PaidInPoint): string | undefined => (point.paidIn > 0 ? `${percent(point.gain / point.paidIn)} do capital investido` : undefined);

export function InvestmentScreen() {
  const { data, projection, baseScenarioId } = useData();
  const assets = data.assets.filter((a) => a.kind === 'investment');
  const [chosen, setChosen] = useRemembered('finplan.investment', assets.map((a) => a.id), assets[0]?.id ?? '');
  const asset = assets.find((a) => a.id === chosen) ?? assets[0];

  const header = (
    <header className="page-header">
      <div>
        <h1>Investimentos</h1>
        <p>O capital investido em cada investimento contra o que ele vale. Os valores são nominais.</p>
      </div>
      {assets.length > 1 && asset && (
        <Segmented label="Investimento" value={asset.id} onChange={setChosen} options={assets.map((a) => ({ value: a.id, label: a.name }))} />
      )}
    </header>
  );
  if (!asset) return <>{header}<Card><Empty>Sem investimentos. Crie um em Dados.</Empty></Card></>;

  const results = projection(baseScenarioId);
  const points = paidInAgainstBalance(data, results, [asset.id], true);
  const closed = results.filter((r) => r.status === 'closed').length;
  const now = points[closed - 1];
  const end = points.at(-1);
  const scenario = data.scenarios.find((s) => s.id === baseScenarioId)!.name;

  const chart = points.map((p) => ({ month: p.month, 'Capital existente': p.balance, 'Capital investido': p.paidIn, Ganho: p.gain }));
  const years = [...new Set(points.map((p) => yearOf(p.month)))].map((year) => {
    const inYear = points.filter((p) => yearOf(p.month) === year);
    const last = inYear.at(-1)!;
    const before = points[points.indexOf(inYear[0]!) - 1];
    return { year, last, added: last.paidIn - (before?.paidIn ?? 0), forecast: now !== undefined && last.month > now.month };
  });

  return (
    <>
      {header}
      <Card title={asset.name} hint={`O capital investido é o primeiro saldo registado mais tudo o que lá foi posto desde então. O ganho é a diferença para o que o investimento vale. Depois do último mês fechado, os valores são os do cenário ${scenario}.`}>
        <div className="stats">
          {now && (
            <>
              <Stat label="Capital existente" value={money(now.balance)} detail={monthLabel(now.month)} />
              <Stat label="Capital investido" value={money(now.paidIn)} detail="Primeiro saldo e reforços" />
              <Stat label="Ganho" value={signedMoney(now.gain)} detail={share(now)} tone={now.gain < 0 ? 'bad' : 'good'} />
            </>
          )}
          {end && end !== now && (
            <>
              <Stat label={`Capital existente em ${yearOf(end.month)}`} value={money(end.balance)} detail={`Projeção para ${monthLabel(end.month)}`} />
              <Stat label={`Capital investido em ${yearOf(end.month)}`} value={money(end.paidIn)} />
              <Stat label={`Ganho em ${yearOf(end.month)}`} value={signedMoney(end.gain)} detail={share(end)} />
            </>
          )}
        </div>
        <ResponsiveContainer width="100%" height={320}>
          <LineChart data={chart} margin={{ top: 16, right: 16, bottom: 0, left: 8 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="month" ticks={yearTicks(chart.map((p) => p.month))} tickFormatter={yearTick} tickLine={false} />
            <YAxis tickFormatter={moneyTick} tickLine={false} axisLine={false} width={64} />
            <Tooltip content={monthTooltip(false)} />
            <Legend itemSorter={null} />
            <Line type="linear" dataKey="Capital existente" stroke={chartColor(0)} strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line type="linear" dataKey="Capital investido" stroke={chartColor(1)} strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line dataKey="Ganho" stroke="transparent" legendType="none" dot={false} activeDot={false} isAnimationActive={false} />
            {now && now !== end && (
              <ReferenceLine x={now.month} stroke="var(--muted)" strokeDasharray="4 4" label={{ value: 'Hoje', position: 'insideTopRight', fill: 'var(--muted)', fontSize: 12 }} />
            )}
          </LineChart>
        </ResponsiveContainer>
      </Card>

      <Card title="Ano a ano" hint="No fim de cada ano. Os anos que ainda não fecharam são projeção.">
        <div className="table-scroll">
          <table>
            <thead><tr><th>Ano</th><th className="num">Investido no ano</th><th className="num">Capital investido</th><th className="num">Capital existente</th><th className="num">Ganho</th><th className="num">Ganho sobre o investido</th><th /></tr></thead>
            <tbody>
              {years.map(({ year, last, added, forecast }) => (
                <tr key={year} className={forecast ? 'muted' : ''}>
                  <td>{year}</td>
                  <td className="num">{money(added)}</td>
                  <td className="num">{money(last.paidIn)}</td>
                  <td className="num">{money(last.balance)}</td>
                  <td className="num">{signedMoney(last.gain)}</td>
                  <td className="num">{last.paidIn > 0 ? percent(last.gain / last.paidIn) : ''}</td>
                  <td>{forecast ? <span className="badge">Projeção</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
