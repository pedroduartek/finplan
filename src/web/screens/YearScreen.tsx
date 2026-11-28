import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { assetReturns, assumedReturn, yearReview } from '../../domain/analysis';
import { nextMonthToClose } from '../../domain/engine';
import { yearOf } from '../../domain/month';
import type { Category } from '../../domain/schema';
import { monthTooltip, moneyTick } from '../components/charts';
import { Card, Empty, Field, Stat } from '../components/ui';
import { money, monthLabel, monthShort, percent, signedMoney } from '../format';
import { assetName, chartColor, goTo, GROUP_LABELS, KIND_LABELS } from '../helpers';
import { useData } from '../store';

const GROUPS = ['needs', 'wants', 'extras'] as const;
const NO_GROUP = 'Sem grupo';

/** More spending is bad, more income is good, and investing more is neither. */
const tone = (kind: Category['kind'], difference: number): string => {
  if (kind === 'investment' || Math.abs(difference) <= 0.5) return '';
  return (difference > 0) === (kind === 'income') ? 'good-text' : 'bad-text';
};

export function YearScreen({ year: wanted }: { year: number | undefined }) {
  const { data, projection, baseScenarioId } = useData();
  const financialName = (data.loans ?? []).length > 0 ? 'Património financeiro' : 'Património';
  const results = projection(baseScenarioId);
  const closed = results.filter((r) => r.status === 'closed');
  const years = [...new Set(closed.map((r) => yearOf(r.month)))].sort((a, b) => b - a);
  const year = wanted !== undefined && years.includes(wanted) ? wanted : years[0];
  const review = year === undefined ? null : yearReview(data, results, year);

  if (year === undefined || !review) {
    return (
      <>
        <header className="page-header"><div><h1>Ano</h1><p>Ainda não há meses fechados.</p></div></header>
        <Card><Empty>O balanço do ano aparece depois de fechar o primeiro mês.</Empty></Card>
      </>
    );
  }

  const inYear = closed.filter((r) => yearOf(r.month) === year);
  const whole = review.months.length === 12;
  const before = review.previous;
  const against = (now: number, then: number | undefined) => (then === undefined ? undefined : `${signedMoney(now - then)} face a ${year - 1}`);
  const hasPlan = review.plannedMonths > 0;

  const usedGroups = [...GROUPS.map((group) => GROUP_LABELS[group]), NO_GROUP];
  const bars = inYear.map((r) => {
    const point: Record<string, number | string> = { month: r.month };
    for (const category of data.categories.filter((c) => c.kind === 'expense')) {
      const key = category.group ? GROUP_LABELS[category.group] : NO_GROUP;
      point[key] = (typeof point[key] === 'number' ? point[key] : 0) + (r.amounts[category.id] ?? 0);
    }
    return point;
  });
  const shownGroups = usedGroups.filter((group) => bars.some((bar) => typeof bar[group] === 'number' && Math.abs(bar[group]) >= 0.005));

  const returns = assetReturns(data, results).filter((r) => r.year === year);
  const columns = 3 + (before ? 2 : 0) + (hasPlan ? 2 : 0);

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Balanço de {year}</h1>
          <p>
            {whole ? 'Os 12 meses estão fechados.' : `${review.months.length} meses fechados, de ${monthLabel(review.months[0]!)} a ${monthLabel(review.months.at(-1)!)}.`}
            {before && !whole && ` A comparação com ${year - 1} usa os mesmos meses.`}
          </p>
        </div>
        <Field label="Ano">
          <select value={year} onChange={(event) => goTo(`ano/${event.target.value}`)}>
            {years.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </Field>
      </header>

      <div className="stats">
        <Stat label="Rendimento" value={money(review.income)} detail={against(review.income, before?.income)} />
        <Stat label="Despesas" value={money(review.expenses)} detail={against(review.expenses, before?.expenses)} />
        <Stat label="Investido" value={money(review.invested)} detail={against(review.invested, before?.invested)} />
        <Stat label="Sobra" value={signedMoney(review.remaining)} tone={review.remaining < -0.5 ? 'bad' : undefined} detail={against(review.remaining, before?.remaining)} />
        <Stat label="Taxa de poupança" value={percent(review.savingsRate)} detail="Sobra e investimento sobre o rendimento" />
        <Stat label={`${financialName} no fim`} value={money(review.netWorthEnd)} detail={`${signedMoney(review.netWorthChange)} no período`} />
      </div>

      <div className="two-columns">
        <Card title={`O que mudou no ${financialName.toLowerCase()}`} hint="A variação das contas e investimentos separada em três partes. A casa e a dívida ficam de fora.">
          <table>
            <tbody>
              <tr><td>Poupado<div className="muted-text">Sobra dos meses e dinheiro investido</div></td><td className="num">{signedMoney(review.saved)}</td></tr>
              <tr><td>Ganhos dos investimentos<div className="muted-text">Subida dos saldos para além do que lá foi posto</div></td><td className="num">{signedMoney(review.investmentGains)}</td></tr>
              <tr><td>Diferença por explicar<div className="muted-text">Saldo real da conta menos o esperado</div></td><td className={`num ${review.unexplained < -0.5 ? 'bad-text' : ''}`}>{signedMoney(review.unexplained)}</td></tr>
              <tr className="total"><td>Variação total</td><td className="num">{signedMoney(review.netWorthChange)}</td></tr>
            </tbody>
          </table>
        </Card>

        <Card title="Rendimento real dos investimentos" hint="Pelos saldos registados ao fechar os meses, descontando o dinheiro que entrou. Ao lado, a taxa anual dos pressupostos.">
          {returns.length === 0 ? <Empty>Sem saldos de investimentos registados neste ano.</Empty> : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr><th>Investimento</th><th className="num">Entradas</th><th className="num">Ganho</th><th className="num">No período</th><th className="num">Pressuposto por ano</th></tr>
                </thead>
                <tbody>
                  {returns.map((item) => (
                    <tr key={item.assetId}>
                      <td>{assetName(data, item.assetId)}<div className="muted-text">{monthShort(item.from)} a {monthShort(item.to)}</div></td>
                      <td className="num">{money(item.contributions)}</td>
                      <td className={`num ${item.gain < -0.5 ? 'bad-text' : ''}`}>{signedMoney(item.gain)}</td>
                      <td className="num">{percent(item.rate, 2)}</td>
                      <td className="num">{percent(assumedReturn(data, baseScenarioId, item.assetId, item.to) ?? assumedReturn(data, baseScenarioId, item.assetId, nextMonthToClose(data) ?? item.to), 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Card title="Despesas por mês" hint="Por grupo de despesa, em cada mês fechado do ano.">
        <ResponsiveContainer width="100%" height={280}>
          <BarChart data={bars} margin={{ top: 8, right: 16, bottom: 0, left: 8 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="month" tickFormatter={(month: string) => monthShort(month).slice(0, 3)} tickLine={false} />
            <YAxis tickFormatter={moneyTick} tickLine={false} axisLine={false} width={64} />
            <Tooltip content={monthTooltip(true)} cursor={{ fill: 'var(--surface-2)' }} />
            {shownGroups.length > 1 && <Legend itemSorter={null} />}
            {shownGroups.map((group) => (
              <Bar key={group} dataKey={group} stackId="expenses" fill={chartColor(usedGroups.indexOf(group))} stroke="var(--surface)" strokeWidth={1} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </Card>

      <Card title="Por categoria"
        hint={hasPlan
          ? `O plano é o que os pressupostos davam para cada mês quando foi fechado${review.plannedMonths < review.months.length ? `; existe para ${review.plannedMonths} de ${review.months.length} meses, e a comparação usa só esses` : ''}.`
          : 'A comparação com o plano aparece nos meses fechados a partir de agora.'}>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Categoria</th><th>Grupo</th><th className="num">{year}</th>
                {before && <><th className="num">{year - 1}</th><th className="num">Diferença</th></>}
                {hasPlan && <><th className="num">Plano</th><th className="num">Face ao plano</th></>}
              </tr>
            </thead>
            <tbody>
              {(['income', 'expense', 'investment'] as const).map((kind) => {
                const rows = review.categories
                  .map((row) => ({ row, category: data.categories.find((c) => c.id === row.categoryId)! }))
                  .filter(({ row, category }) => category.kind === kind
                    && !(Math.abs(row.actual) < 0.005 && Math.abs(row.previous ?? 0) < 0.005 && Math.abs(row.planned ?? 0) < 0.005));
                if (rows.length === 0) return null;
                return [
                  <tr key={kind} className="section"><td colSpan={columns}>{KIND_LABELS[kind]}</td></tr>,
                  ...rows.map(({ row, category }) => (
                    <tr key={category.id}>
                      <td>{category.name}</td>
                      <td className="muted-text">{category.group ? GROUP_LABELS[category.group] : ''}</td>
                      <td className="num">{money(row.actual)}</td>
                      {before && <>
                        <td className="num">{money(row.previous ?? 0)}</td>
                        <td className={`num ${tone(kind, row.actual - (row.previous ?? 0))}`}>{signedMoney(row.actual - (row.previous ?? 0))}</td>
                      </>}
                      {hasPlan && <>
                        <td className="num">{money(row.planned ?? 0)}</td>
                        <td className={`num ${tone(kind, row.actualInPlannedMonths - (row.planned ?? 0))}`}>{signedMoney(row.actualInPlannedMonths - (row.planned ?? 0))}</td>
                      </>}
                    </tr>
                  )),
                ];
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
