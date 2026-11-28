import { mdiDeleteOutline, mdiPencilOutline, mdiPlus } from '@mdi/js';
import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { lastClosedMonth, nextMonthToClose, plannedRepayments } from '../../domain/engine';
import { homeValuer, loanRateAt, loanSchedule, loanTotals, type DebtRow } from '../../domain/loans';
import { addMonths, isMonth, monthIndex, yearOf, type Month } from '../../domain/month';
import { newId } from '../../domain/operations';
import type { FinplanData, Loan, LoanRate, Repayment, Sweep } from '../../domain/schema';
import { monthTooltip, moneyTick, yearTick, yearTicks } from '../components/charts';
import { Button, Card, ConfirmButton, Empty, Field, MonthInput, NumberInput, reveal, Stat } from '../components/ui';
import { money, moneyExact, MONTH_NAMES, monthLabel, monthShort, percent, signedMoney } from '../format';
import { categoryName, changeScenario, chartColor, currentMonth } from '../helpers';
import { useData } from '../store';

type LoanDraft = { id?: string; name: string; from: string; amount?: number; end: string; annualRate?: number; categoryId?: string; propertyValue?: number };
type RateDraft = { from: string; annualRate?: number; earlyRepaymentFee?: number };
type Valuation = NonNullable<Loan['propertyValues']>[number];
type Evolution = 'fixed' | 'inflation' | 'interest' | 'both';
type ValueDraft = { from: string; value?: number; evolution: Evolution };
type SweepDraft = { id?: string; monthOfYear: number; keep?: number; keepInMoneyOf?: string; from: string; until?: string; effect: Sweep['effect'] };
type RepaymentDraft = { id?: string; amount?: number; recurrence: Repayment['recurrence']; from: string; until?: string; effect: Repayment['effect'] };

const changeLoan = (data: FinplanData, loanId: string, change: (loan: Loan) => Loan): FinplanData =>
  ({ ...data, loans: (data.loans ?? []).map((loan) => (loan.id === loanId ? change(structuredClone(loan)) : loan)) });

const duration = (months: number): string => {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [years > 0 ? `${years} ${years === 1 ? 'ano' : 'anos'}` : '', rest > 0 ? `${rest} ${rest === 1 ? 'mês' : 'meses'}` : ''].filter(Boolean);
  return parts.join(' e ') || 'Nada';
};

const repaymentTiming = (repayment: Repayment): string =>
  repayment.recurrence === 'once'
    ? `Uma vez, em ${monthShort(repayment.from)}`
    : `Todos os meses, desde ${monthShort(repayment.from)}${repayment.until ? ` até ${monthShort(repayment.until)}` : ''}`;

const EVOLUTION_LABELS: Record<Evolution, string> = {
  fixed: 'Fica fixo',
  inflation: 'Acompanha a inflação',
  interest: 'Soma os juros do crédito',
  both: 'Soma os juros do crédito e acompanha a inflação',
};
const evolutionOf = (valuation: Valuation): Evolution =>
  valuation.addsInterest ? (valuation.growsWithInflation ? 'both' : 'interest') : valuation.growsWithInflation ? 'inflation' : 'fixed';

const EFFECT_LABELS: Record<Repayment['effect'], string> = {
  payment: 'Baixa a prestação',
  term: 'Encurta o prazo',
};

/** The loans: what is owed, the rates, capital repaid ahead of schedule in each scenario, and what each scenario costs. */
export function LoanScreen() {
  const { data, update, saving, baseScenarioId } = useData();
  const loans = data.loans ?? [];
  const [loanId, setLoanId] = useState(loans[0]?.id ?? '');
  const [draft, setDraft] = useState<LoanDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loan = loans.find((item) => item.id === loanId) ?? loans[0];
  const expenseCategories = data.categories.filter((c) => c.kind === 'expense' && !c.archived);

  const submit = () => {
    if (!draft) return;
    const name = draft.name.trim();
    if (!name || !isMonth(draft.from) || !isMonth(draft.end)) return setError('Indique o nome, o mês da dívida e o mês da última prestação.');
    if (draft.amount === undefined || draft.amount <= 0) return setError('Indique a dívida.');
    if (draft.end <= draft.from) return setError('A última prestação tem de ser depois do mês da dívida.');
    if (!draft.id && draft.annualRate === undefined) return setError('Indique a taxa de juro anual.');
    const existing = loans.find((item) => item.id === draft.id);
    const id = draft.id ?? newId('loan');
    const next: Loan = {
      id, name, from: draft.from, amount: draft.amount, end: draft.end,
      rates: existing?.rates ?? [{ from: draft.from, annualRate: draft.annualRate! }],
      ...(draft.categoryId ? { categoryId: draft.categoryId } : {}),
      ...(draft.propertyValue ? { propertyValue: draft.propertyValue } : {}),
      ...(draft.propertyValue && existing?.propertyValues?.length ? { propertyValues: existing.propertyValues } : {}),
    };
    setError(null);
    void update(
      (current) => ({ ...current, loans: existing ? (current.loans ?? []).map((item) => (item.id === id ? next : item)) : [...(current.loans ?? []), next] }),
      'Empréstimo guardado.',
    ).then((saved) => { if (saved) { setDraft(null); setLoanId(id); } });
  };
  const remove = (id: string) => void update((current) => ({
    ...current,
    loans: (current.loans ?? []).filter((item) => item.id !== id),
    months: current.months.map((record) => {
      if (record.debts?.[id] === undefined) return record;
      const { [id]: _, ...debts } = record.debts;
      return { ...record, debts };
    }),
    scenarios: current.scenarios.map((s) => ({
      ...s,
      ...(s.repayments ? { repayments: s.repayments.filter((r) => r.loanId !== id) } : {}),
      ...(s.sweeps ? { sweeps: s.sweeps.filter((r) => r.loanId !== id) } : {}),
    })),
  }), 'Empréstimo apagado.');

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Crédito</h1>
          <p>A dívida fica à parte do património: aparece ao lado, com o valor da casa. A prestação entra no orçamento da categoria que a paga.</p>
        </div>
        <div className="toolbar">
          {loans.length > 1 && (
            <Field label="Empréstimo">
              <select aria-label="Empréstimo" value={loan?.id ?? ''} onChange={(event) => setLoanId(event.target.value)}>
                {loans.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </Field>
          )}
          <Button icon={mdiPlus} onClick={() => { setError(null); setDraft({ name: '', from: lastClosedMonth(data) ?? currentMonth(), end: '' }); }}>Novo empréstimo</Button>
        </div>
      </header>

      {draft && (
        <Card title={draft.id ? 'Editar empréstimo' : 'Novo empréstimo'}>
          <form ref={reveal} onSubmit={(event) => { event.preventDefault(); submit(); }}>
            <div className="form-row">
              <Field label="Nome"><input type="text" aria-label="Nome do empréstimo" maxLength={80} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></Field>
              <Field label="Dívida"><NumberInput label="Dívida" value={draft.amount} onChange={(amount) => setDraft({ ...draft, amount })} /></Field>
              <Field label="No fim de"><MonthInput label="Mês da dívida" value={draft.from} onChange={(from) => setDraft({ ...draft, from })} /></Field>
              <Field label="Última prestação"><MonthInput label="Última prestação" value={draft.end} max="2080-12" onChange={(end) => setDraft({ ...draft, end })} /></Field>
              {!draft.id && <Field label="Taxa de juro anual"><NumberInput label="Taxa de juro anual" width="narrow" scale={100} suffix="%" value={draft.annualRate} onChange={(annualRate) => setDraft({ ...draft, annualRate })} /></Field>}
            </div>
            <div className="form-row" style={{ marginTop: 12 }}>
              <Field label="Categoria que paga a prestação">
                <select value={draft.categoryId ?? ''} onChange={(event) => setDraft({ ...draft, categoryId: event.target.value || undefined })}>
                  <option value="">Nenhuma categoria</option>
                  {expenseCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
              <Field label="Valor da casa (opcional)"><NumberInput label="Valor da casa" value={draft.propertyValue} onChange={(propertyValue) => setDraft({ ...draft, propertyValue })} /></Field>
              <Button type="submit" variant="primary" disabled={saving}>Guardar empréstimo</Button>
              <Button variant="quiet" onClick={() => setDraft(null)}>Cancelar</Button>
            </div>
            <p className="hint" style={{ marginTop: 10 }}>
              Com uma categoria escolhida, a prestação soma-se ao orçamento mensal dela: a regra dessa categoria em Pressupostos deve ter só o que se paga além da prestação, como os seguros.
            </p>
            {error && <p className="form-error">{error}</p>}
          </form>
        </Card>
      )}

      {!loan && !draft && <Card><Empty>Sem empréstimos. Crie um para ver a dívida, os juros e o efeito de amortizar antes do prazo.</Empty></Card>}

      {loan && (
        <LoanDetail
          key={loan.id}
          loan={loan}
          baseScenarioId={baseScenarioId}
          onEdit={() => { setError(null); setDraft({ id: loan.id, name: loan.name, from: loan.from, amount: loan.amount, end: loan.end, categoryId: loan.categoryId, propertyValue: loan.propertyValue }); }}
          onDelete={() => remove(loan.id)}
        />
      )}
    </>
  );
}

function LoanDetail({ loan, baseScenarioId, onEdit, onDelete }: { loan: Loan; baseScenarioId: string; onEdit: () => void; onDelete: () => void }) {
  const { data, update, saving } = useData();
  const [scenarioId, setScenarioId] = useState(baseScenarioId);
  const scenario = data.scenarios.find((s) => s.id === scenarioId) ?? data.scenarios[0]!;
  const parent = scenario.parentId ? data.scenarios.find((s) => s.id === scenario.parentId) : undefined;
  const [rateDraft, setRateDraft] = useState<RateDraft | null>(null);
  const [repaymentDraft, setRepaymentDraft] = useState<RepaymentDraft | null>(null);
  const [debtDraft, setDebtDraft] = useState<{ month: string; amount?: number } | null>(null);
  const [valueDraft, setValueDraft] = useState<ValueDraft | null>(null);
  const [sweepDraft, setSweepDraft] = useState<SweepDraft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const lastClosed = lastClosedMonth(data);
  const from: Month = nextMonthToClose(data) ?? addMonths(loan.from, 1);
  const scenarios = data.scenarios.map((s, index) => {
    const rows = loanSchedule(data, loan, plannedRepayments(data, s.id));
    return { scenario: s, color: chartColor(index), rows, totals: loanTotals(rows, from) };
  });
  const base = scenarios[0]!;
  const chosen = scenarios.find((s) => s.scenario.id === scenario.id) ?? base;
  const now = base.rows.filter((row) => lastClosed === undefined || row.month <= lastClosed).at(-1) ?? base.rows[0]!;
  const next = base.rows.find((row) => row.month === from);
  const rates = loan.rates.slice().sort((a, b) => (a.from < b.from ? -1 : 1));
  const values = (loan.propertyValues ?? []).slice().sort((a, b) => (a.from < b.from ? -1 : 1));
  const home = homeValuer(data, loan);
  const homeNow = home(now.month);
  const closedMonths = data.months.filter((m) => m.closed && m.month >= loan.from).map((m) => m.month);
  const recorded = data.months.filter((m) => m.closed && m.debts?.[loan.id] !== undefined).length;

  const saveRate = () => {
    if (!rateDraft) return;
    if (!isMonth(rateDraft.from) || rateDraft.annualRate === undefined) return setError('Indique o mês e a taxa anual.');
    const rate: LoanRate = { from: rateDraft.from, annualRate: rateDraft.annualRate, ...(rateDraft.earlyRepaymentFee ? { earlyRepaymentFee: rateDraft.earlyRepaymentFee } : {}) };
    setError(null);
    void update((current) => changeLoan(current, loan.id, (item) => ({ ...item, rates: [...item.rates.filter((r) => r.from !== rate.from), rate] })), 'Taxa guardada.')
      .then((saved) => { if (saved) setRateDraft(null); });
  };
  const saveValue = () => {
    if (!valueDraft) return;
    const { from: since, value, evolution } = valueDraft;
    if (!isMonth(since) || since <= loan.from || value === undefined || value <= 0) return setError(`Indique o valor e um mês depois de ${monthShort(loan.from)}.`);
    const valuation: Valuation = {
      from: since, value,
      ...(evolution === 'interest' || evolution === 'both' ? { addsInterest: true } : {}),
      ...(evolution === 'inflation' || evolution === 'both' ? { growsWithInflation: true } : {}),
    };
    setError(null);
    void update((current) => changeLoan(current, loan.id, (item) => ({ ...item, propertyValues: [...(item.propertyValues ?? []).filter((v) => v.from !== since), valuation] })), 'Valor da casa guardado.')
      .then((saved) => { if (saved) setValueDraft(null); });
  };
  const saveSweep = () => {
    if (!sweepDraft) return;
    if (sweepDraft.keep === undefined || sweepDraft.keep < 0 || !isMonth(sweepDraft.from)) return setError('Indique o valor que fica na conta e o mês de início.');
    if (sweepDraft.until && sweepDraft.until < sweepDraft.from) return setError('O fim não pode ser anterior ao início.');
    const sweep: Sweep = {
      id: sweepDraft.id ?? newId('sweep'), loanId: loan.id, monthOfYear: sweepDraft.monthOfYear, keep: sweepDraft.keep, from: sweepDraft.from, effect: sweepDraft.effect,
      ...(sweepDraft.keepInMoneyOf ? { keepInMoneyOf: sweepDraft.keepInMoneyOf } : {}),
      ...(sweepDraft.until ? { until: sweepDraft.until } : {}),
    };
    setError(null);
    void update((current) => changeScenario(current, scenario.id, (s) => ({ ...s, sweeps: [...(s.sweeps ?? []).filter((r) => r.id !== sweep.id), sweep] })), 'Regra guardada.')
      .then((saved) => { if (saved) setSweepDraft(null); });
  };
  const saveRepayment = () => {
    if (!repaymentDraft) return;
    if (repaymentDraft.amount === undefined || repaymentDraft.amount <= 0 || !isMonth(repaymentDraft.from)) return setError('Indique o valor e o mês.');
    const monthly = repaymentDraft.recurrence === 'monthly';
    if (monthly && repaymentDraft.until && repaymentDraft.until < repaymentDraft.from) return setError('O fim não pode ser anterior ao início.');
    const repayment: Repayment = {
      id: repaymentDraft.id ?? newId('repayment'), loanId: loan.id, amount: repaymentDraft.amount, recurrence: repaymentDraft.recurrence,
      from: repaymentDraft.from, effect: repaymentDraft.effect, ...(monthly && repaymentDraft.until ? { until: repaymentDraft.until } : {}),
    };
    setError(null);
    void update((current) => changeScenario(current, scenario.id, (s) => ({ ...s, repayments: [...(s.repayments ?? []).filter((r) => r.id !== repayment.id), repayment] })), 'Amortização guardada.')
      .then((saved) => { if (saved) setRepaymentDraft(null); });
  };
  const saveDebt = () => {
    if (!debtDraft || !closedMonths.includes(debtDraft.month)) return;
    const { month, amount } = debtDraft;
    void update((current) => ({
      ...current,
      months: current.months.map((record) => {
        if (record.month !== month) return record;
        const { [loan.id]: _, ...others } = record.debts ?? {};
        return { ...record, debts: amount === undefined ? others : { ...others, [loan.id]: amount } };
      }),
    }), 'Dívida guardada.').then((saved) => { if (saved) setDebtDraft(null); });
  };

  const repayments = [
    ...(parent?.repayments ?? []).filter((r) => r.loanId === loan.id).map((repayment) => ({ repayment, own: false })),
    ...(scenario.repayments ?? []).filter((r) => r.loanId === loan.id).map((repayment) => ({ repayment, own: true })),
  ];
  const written = new Set(repayments.map((r) => r.repayment.id));
  const computed = plannedRepayments(data, scenario.id).filter((r) => r.loanId === loan.id && !written.has(r.id));
  const sweeps = [
    ...(parent?.sweeps ?? []).filter((r) => r.loanId === loan.id).map((sweep) => ({ sweep, own: false })),
    ...(scenario.sweeps ?? []).filter((r) => r.loanId === loan.id).map((sweep) => ({ sweep, own: true })),
  ];

  const months = [...new Set(scenarios.flatMap((s) => s.rows.map((row) => row.month)))].sort();
  const byMonth = scenarios.map((s) => new Map(s.rows.map((row) => [row.month, row])));
  const debtChart = months.map((month) => {
    const point: Record<string, number | string> = { month };
    scenarios.forEach((s, index) => { point[s.scenario.id] = byMonth[index]!.get(month)?.balance ?? 0; });
    return point;
  });
  const yearly = [...new Set(chosen.rows.map((row) => yearOf(row.month)))].map((year) => {
    const rows = chosen.rows.filter((row) => yearOf(row.month) === year);
    const sum = (pick: (row: DebtRow) => number) => rows.reduce((total, row) => total + pick(row), 0);
    return { year: String(year), Juros: sum((r) => r.interest), Capital: sum((r) => r.capital), 'Antes do prazo': sum((r) => r.extra) };
  });
  const hasExtra = yearly.some((y) => y['Antes do prazo'] > 0);
  const cost = (totals: typeof base.totals) => totals.interest + totals.fees;

  return (
    <>
      <Card title={loan.name} actions={
        <>
          <Button variant="quiet" icon={mdiPencilOutline} onClick={onEdit}>Editar</Button>
          <ConfirmButton icon={mdiDeleteOutline} confirmLabel="Apagar este empréstimo" disabled={saving} onConfirm={onDelete}>Apagar</ConfirmButton>
        </>
      }>
        <div className="stats">
          <Stat label={`Dívida em ${monthShort(now.month)}`} value={money(now.balance)} detail={`De ${money(loan.amount)} em ${monthShort(loan.from)}`} />
          <Stat label="Taxa em vigor" value={percent(loanRateAt(loan, from).annualRate, 3)} detail={`Em ${monthShort(from)}`} />
          {next && <Stat label={`Prestação de ${monthShort(from)}`} value={moneyExact(next.interest + next.capital)} detail={`Juros ${moneyExact(next.interest)}, capital ${moneyExact(next.capital)}`} />}
          <Stat label="Última prestação" value={base.totals.paidOff ? monthShort(base.totals.paidOff) : 'Sem fim'} detail={base.totals.paidOff ? `Faltam ${duration(monthIndex(base.totals.paidOff) - monthIndex(from) + 1)}` : undefined} />
          <Stat label="Juros por pagar" value={money(base.totals.interest)} detail={`Cenário ${base.scenario.name}, desde ${monthShort(from)}`} />
          {homeNow !== undefined && <Stat label="Capital próprio na casa" value={money(homeNow - now.balance)} detail={`Casa a ${money(homeNow)}, menos a dívida`} />}
        </div>
        <p className="hint">
          {loan.categoryId ? `A prestação soma-se ao orçamento de ${categoryName(data, loan.categoryId)}.` : 'Sem categoria: a prestação não entra no orçamento.'}
          {' '}Dívida confirmada em {recorded} {recorded === 1 ? 'mês fechado' : 'meses fechados'}; nos outros é calculada pela taxa.
        </p>
        {closedMonths.length > 0 && (debtDraft === null
          ? <div className="toolbar" style={{ marginTop: 10 }}><Button variant="quiet" icon={mdiPencilOutline} onClick={() => setDebtDraft({ month: closedMonths.at(-1)!, amount: data.months.find((m) => m.month === closedMonths.at(-1))?.debts?.[loan.id] })}>Acertar a dívida de um mês fechado</Button></div>
          : (
            <form ref={reveal} className="form-box" onSubmit={(event) => { event.preventDefault(); saveDebt(); }}>
              <div className="form-row">
                <Field label="Mês fechado">
                  <select aria-label="Mês fechado" value={debtDraft.month} onChange={(event) => setDebtDraft({ month: event.target.value, amount: data.months.find((m) => m.month === event.target.value)?.debts?.[loan.id] })}>
                    {closedMonths.slice().reverse().map((month) => <option key={month} value={month}>{monthLabel(month)}</option>)}
                  </select>
                </Field>
                <Field label="Dívida no fim do mês">
                  <NumberInput label="Dívida no fim do mês" value={debtDraft.amount} placeholder="Calculada" onChange={(amount) => setDebtDraft({ ...debtDraft, amount })} />
                </Field>
                <Button type="submit" variant="primary" disabled={saving}>Guardar dívida</Button>
                <Button variant="quiet" onClick={() => setDebtDraft(null)}>Cancelar</Button>
              </div>
              <p className="hint" style={{ marginTop: 8 }}>O valor do extrato do banco. Vazio volta ao valor calculado.</p>
            </form>
          ))}
      </Card>

      {loan.propertyValue !== undefined && (
        <Card
          title="Valor da casa"
          hint="Quanto vale a casa a partir de cada mês. Um valor novo conta desse mês em diante e os meses anteriores ficam como estavam. Daí em diante pode ficar fixo, acompanhar a inflação ou somar os juros que o crédito custa sem amortizações antes do prazo."
          actions={<Button icon={mdiPlus} onClick={() => { setError(null); setValueDraft({ from: currentMonth(), evolution: 'fixed' }); }}>Novo valor</Button>}
        >
          <div className="table-scroll">
            <table>
              <thead><tr><th>Desde</th><th className="num">Valor</th><th className="num">Diferença</th><th>Daí em diante</th><th /></tr></thead>
              <tbody>
                <tr>
                  <td>{monthShort(loan.from)}</td>
                  <td className="num">{money(loan.propertyValue)}</td>
                  <td />
                  <td>{EVOLUTION_LABELS.fixed}</td>
                  <td className="actions"><Button variant="quiet" icon={mdiPencilOutline} onClick={onEdit}>Editar</Button></td>
                </tr>
                {values.map((item) => (
                  <tr key={item.from}>
                    <td>{monthShort(item.from)}</td>
                    <td className="num">{money(item.value)}</td>
                    <td className="num">{signedMoney(item.value - (home(addMonths(item.from, -1)) ?? item.value))}</td>
                    <td>{EVOLUTION_LABELS[evolutionOf(item)]}</td>
                    <td className="actions">
                      <Button variant="quiet" icon={mdiPencilOutline} onClick={() => { setError(null); setValueDraft({ from: item.from, value: item.value, evolution: evolutionOf(item) }); }}>Editar</Button>
                      <ConfirmButton icon={mdiDeleteOutline} confirmLabel="Apagar valor" disabled={saving}
                        onConfirm={() => void update((current) => changeLoan(current, loan.id, (changed) => ({ ...changed, propertyValues: (changed.propertyValues ?? []).filter((v) => v.from !== item.from) })), 'Valor da casa apagado.')}>
                        Apagar
                      </ConfirmButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {valueDraft && (
            <form ref={reveal} className="form-box" onSubmit={(event) => { event.preventDefault(); saveValue(); }}>
              <div className="form-row">
                <Field label="Desde"><MonthInput label="Desde" value={valueDraft.from} max="2080-12" onChange={(month) => setValueDraft({ ...valueDraft, from: month })} /></Field>
                <Field label="Valor da casa"><NumberInput label="Valor da casa" value={valueDraft.value} onChange={(value) => setValueDraft({ ...valueDraft, value })} /></Field>
                <Field label="Daí em diante">
                  <select aria-label="Evolução do valor" value={valueDraft.evolution} onChange={(event) => setValueDraft({ ...valueDraft, evolution: event.target.value as Evolution })}>
                    {(Object.keys(EVOLUTION_LABELS) as Evolution[]).map((key) => <option key={key} value={key}>{EVOLUTION_LABELS[key]}</option>)}
                  </select>
                </Field>
                <Button type="submit" variant="primary" disabled={saving}>Guardar valor</Button>
                <Button variant="quiet" onClick={() => setValueDraft(null)}>Cancelar</Button>
              </div>
              {error && <p className="form-error">{error}</p>}
            </form>
          )}
        </Card>
      )}

      <Card
        title="Taxas de juro"
        hint="A taxa anual a partir de cada mês. Quando muda, a prestação é recalculada para o prazo que falta. Numa taxa variável, escreva o indexante que espera mais o spread."
        actions={<Button icon={mdiPlus} onClick={() => { setError(null); setRateDraft({ from }); }}>Nova taxa</Button>}
      >
        <div className="table-scroll">
          <table>
            <thead><tr><th>Desde</th><th className="num">Taxa anual</th><th className="num">Comissão por amortizar antes do prazo</th><th /></tr></thead>
            <tbody>
              {rates.map((rate) => (
                <tr key={rate.from}>
                  <td>{monthShort(rate.from)}</td>
                  <td className="num">{percent(rate.annualRate, 3)}</td>
                  <td className="num">{rate.earlyRepaymentFee ? percent(rate.earlyRepaymentFee, 2) : 'Nenhuma'}</td>
                  <td className="actions">
                    <Button variant="quiet" icon={mdiPencilOutline} onClick={() => { setError(null); setRateDraft({ ...rate }); }}>Editar</Button>
                    {rates.length > 1 && (
                      <ConfirmButton icon={mdiDeleteOutline} confirmLabel="Apagar taxa" disabled={saving}
                        onConfirm={() => void update((current) => changeLoan(current, loan.id, (item) => ({ ...item, rates: item.rates.filter((r) => r.from !== rate.from) })), 'Taxa apagada.')}>
                        Apagar
                      </ConfirmButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rateDraft && (
          <form ref={reveal} className="form-box" onSubmit={(event) => { event.preventDefault(); saveRate(); }}>
            <div className="form-row">
              <Field label="Desde"><MonthInput label="Desde" value={rateDraft.from} max="2080-12" onChange={(month) => setRateDraft({ ...rateDraft, from: month })} /></Field>
              <Field label="Taxa anual"><NumberInput label="Taxa anual" width="narrow" scale={100} suffix="%" value={rateDraft.annualRate} onChange={(annualRate) => setRateDraft({ ...rateDraft, annualRate })} /></Field>
              <Field label="Comissão por amortizar antes do prazo"><NumberInput label="Comissão" width="narrow" scale={100} suffix="%" value={rateDraft.earlyRepaymentFee} placeholder="Nenhuma" onChange={(earlyRepaymentFee) => setRateDraft({ ...rateDraft, earlyRepaymentFee })} /></Field>
              <Button type="submit" variant="primary" disabled={saving}>Guardar taxa</Button>
              <Button variant="quiet" onClick={() => setRateDraft(null)}>Cancelar</Button>
            </div>
            {error && <p className="form-error">{error}</p>}
          </form>
        )}
      </Card>

      <Card
        title="Amortizar antes do prazo"
        hint="Capital entregue além da prestação, em cada cenário. Sai da conta no mês em que é entregue, com a comissão da taxa em vigor."
        actions={
          <>
            {data.scenarios.length > 1 && (
              <Field label="Cenário">
                <select aria-label="Cenário" value={scenario.id} onChange={(event) => { setScenarioId(event.target.value); setRepaymentDraft(null); }}>
                  {data.scenarios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </Field>
            )}
            <Button icon={mdiPlus} onClick={() => { setError(null); setRepaymentDraft({ recurrence: 'once', from, effect: 'term' }); }}>Nova amortização</Button>
          </>
        }
      >
        {repayments.length + computed.length === 0 ? <Empty>Sem amortizações no cenário {scenario.name}. Para comparar, crie um cenário em Pressupostos e ponha a amortização só nele.</Empty> : (
          <div className="table-scroll">
            <table>
              <thead><tr><th className="num">Valor</th><th>Quando</th><th>Efeito</th><th /><th /></tr></thead>
              <tbody>
                {repayments.map(({ repayment, own }) => (
                  <tr key={repayment.id} className={own ? '' : 'muted'}>
                    <td className="num">{moneyExact(repayment.amount)}</td>
                    <td>{repaymentTiming(repayment)}</td>
                    <td>{EFFECT_LABELS[repayment.effect]}</td>
                    <td>{own ? null : <span className="badge">Herdado do base</span>}</td>
                    <td className="actions">
                      {own && (
                        <>
                          <Button variant="quiet" icon={mdiPencilOutline} onClick={() => { setError(null); setRepaymentDraft({ ...repayment }); }}>Editar</Button>
                          <ConfirmButton icon={mdiDeleteOutline} confirmLabel="Apagar amortização" disabled={saving}
                            onConfirm={() => void update((current) => changeScenario(current, scenario.id, (s) => ({ ...s, repayments: (s.repayments ?? []).filter((r) => r.id !== repayment.id) })), 'Amortização apagada.')}>
                            Apagar
                          </ConfirmButton>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
                {computed.map((repayment) => (
                  <tr key={repayment.id} className="muted">
                    <td className="num">{moneyExact(repayment.amount)}</td>
                    <td>{repaymentTiming(repayment)}</td>
                    <td>{EFFECT_LABELS[repayment.effect]}</td>
                    <td><span className="badge">Calculada pelo excesso da conta</span></td>
                    <td />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {repaymentDraft && (
          <form ref={reveal} className="form-box" onSubmit={(event) => { event.preventDefault(); saveRepayment(); }}>
            <div className="form-row">
              <Field label="Valor"><NumberInput label="Valor" value={repaymentDraft.amount} onChange={(amount) => setRepaymentDraft({ ...repaymentDraft, amount })} /></Field>
              <Field label="Repetição">
                <select value={repaymentDraft.recurrence} onChange={(event) => setRepaymentDraft({ ...repaymentDraft, recurrence: event.target.value as Repayment['recurrence'] })}>
                  <option value="once">Uma vez</option>
                  <option value="monthly">Todos os meses</option>
                </select>
              </Field>
              <Field label={repaymentDraft.recurrence === 'once' ? 'Mês' : 'Desde'}><MonthInput label="Início" value={repaymentDraft.from} max="2080-12" onChange={(month) => setRepaymentDraft({ ...repaymentDraft, from: month })} /></Field>
              {repaymentDraft.recurrence === 'monthly' && (
                <Field label="Até (opcional)"><MonthInput label="Fim" optional max="2080-12" value={repaymentDraft.until ?? ''} onChange={(until) => setRepaymentDraft({ ...repaymentDraft, until: until || undefined })} /></Field>
              )}
              <Field label="Efeito">
                <select value={repaymentDraft.effect} onChange={(event) => setRepaymentDraft({ ...repaymentDraft, effect: event.target.value as Repayment['effect'] })}>
                  <option value="term">Encurta o prazo, mantém a prestação</option>
                  <option value="payment">Baixa a prestação, mantém o prazo</option>
                </select>
              </Field>
              <Button type="submit" variant="primary" disabled={saving}>Guardar amortização</Button>
              <Button variant="quiet" onClick={() => setRepaymentDraft(null)}>Cancelar</Button>
            </div>
            {error && <p className="form-error">{error}</p>}
          </form>
        )}
      </Card>

      <Card
        title="Amortizar o excesso da conta"
        hint={`Uma vez por ano, o que a conta tiver acima de um valor vai para o empréstimo, no cenário ${scenario.name}. A amortização é calculada pelo plano e muda sozinha quando os pressupostos mudam; aparece na lista de cima.`}
        actions={<Button icon={mdiPlus} onClick={() => { setError(null); setSweepDraft({ monthOfYear: 12, from, keepInMoneyOf: currentMonth(), effect: 'payment' }); }}>Nova regra</Button>}
      >
        {sweeps.length === 0 ? <Empty>Sem regras no cenário {scenario.name}.</Empty> : (
          <div className="table-scroll">
            <table>
              <thead><tr><th>Mês</th><th className="num">Fica na conta</th><th>Quando</th><th>Efeito</th><th /><th /></tr></thead>
              <tbody>
                {sweeps.map(({ sweep, own }) => (
                  <tr key={sweep.id} className={own ? '' : 'muted'}>
                    <td>{MONTH_NAMES[sweep.monthOfYear - 1]}</td>
                    <td className="num">{money(sweep.keep)}{sweep.keepInMoneyOf ? ` a preços de ${monthShort(sweep.keepInMoneyOf)}` : ''}</td>
                    <td>Desde {monthShort(sweep.from)}{sweep.until ? ` até ${monthShort(sweep.until)}` : ''}</td>
                    <td>{EFFECT_LABELS[sweep.effect]}</td>
                    <td>{own ? null : <span className="badge">Herdado do base</span>}</td>
                    <td className="actions">
                      {own && (
                        <>
                          <Button variant="quiet" icon={mdiPencilOutline} onClick={() => { setError(null); setSweepDraft({ ...sweep }); }}>Editar</Button>
                          <ConfirmButton icon={mdiDeleteOutline} confirmLabel="Apagar regra" disabled={saving}
                            onConfirm={() => void update((current) => changeScenario(current, scenario.id, (s) => ({ ...s, sweeps: (s.sweeps ?? []).filter((r) => r.id !== sweep.id) })), 'Regra apagada.')}>
                            Apagar
                          </ConfirmButton>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {sweepDraft && (
          <form ref={reveal} className="form-box" onSubmit={(event) => { event.preventDefault(); saveSweep(); }}>
            <div className="form-row">
              <Field label="Mês do ano">
                <select aria-label="Mês do ano" value={sweepDraft.monthOfYear} onChange={(event) => setSweepDraft({ ...sweepDraft, monthOfYear: Number(event.target.value) })}>
                  {MONTH_NAMES.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}
                </select>
              </Field>
              <Field label="Fica na conta"><NumberInput label="Fica na conta" value={sweepDraft.keep} onChange={(keep) => setSweepDraft({ ...sweepDraft, keep })} /></Field>
              <Field label="A preços de (opcional)"><MonthInput label="A preços de" optional max="2080-12" value={sweepDraft.keepInMoneyOf ?? ''} onChange={(month) => setSweepDraft({ ...sweepDraft, keepInMoneyOf: month || undefined })} /></Field>
              <Field label="Desde"><MonthInput label="Desde" value={sweepDraft.from} max="2080-12" onChange={(month) => setSweepDraft({ ...sweepDraft, from: month })} /></Field>
              <Field label="Até (opcional)"><MonthInput label="Até" optional max="2080-12" value={sweepDraft.until ?? ''} onChange={(until) => setSweepDraft({ ...sweepDraft, until: until || undefined })} /></Field>
              <Field label="Efeito">
                <select value={sweepDraft.effect} onChange={(event) => setSweepDraft({ ...sweepDraft, effect: event.target.value as Sweep['effect'] })}>
                  <option value="payment">Baixa a prestação, mantém o prazo</option>
                  <option value="term">Encurta o prazo, mantém a prestação</option>
                </select>
              </Field>
              <Button type="submit" variant="primary" disabled={saving}>Guardar regra</Button>
              <Button variant="quiet" onClick={() => setSweepDraft(null)}>Cancelar</Button>
            </div>
            <p className="hint" style={{ marginTop: 8 }}>Com um mês em "A preços de", o valor que fica na conta sobe com a inflação desde esse mês. Sem ele, fica fixo.</p>
            {error && <p className="form-error">{error}</p>}
          </form>
        )}
      </Card>

      <Card title="O que cada cenário custa" hint={`A contar de ${monthLabel(from)}, com as taxas de cima. O custo são os juros e as comissões; o capital é sempre o mesmo.`}>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Cenário</th><th>Última prestação</th><th className="num">Prestação de {monthShort(from)}</th>
                <th className="num">Entregue antes do prazo</th><th className="num">Juros</th><th className="num">Comissões</th><th className="num">Custo</th>
              </tr>
            </thead>
            <tbody>
              {scenarios.map((s) => {
                const sooner = s !== base && s.totals.paidOff && base.totals.paidOff ? monthIndex(base.totals.paidOff) - monthIndex(s.totals.paidOff) : 0;
                const difference = s !== base ? cost(s.totals) - cost(base.totals) : 0;
                return (
                  <tr key={s.scenario.id}>
                    <td><span className="dot" style={{ background: s.color }} /> {s.scenario.name}</td>
                    <td>
                      {s.totals.paidOff ? monthShort(s.totals.paidOff) : 'Sem fim'}
                      {sooner !== 0 && <div className="muted-text">{duration(Math.abs(sooner))} {sooner > 0 ? 'mais cedo' : 'mais tarde'}</div>}
                    </td>
                    <td className="num">{moneyExact(s.totals.instalment)}</td>
                    <td className="num">{money(s.totals.extra)}</td>
                    <td className="num">{money(s.totals.interest)}</td>
                    <td className="num">{money(s.totals.fees)}</td>
                    <td className="num">
                      <strong>{money(cost(s.totals))}</strong>
                      {Math.abs(difference) >= 0.5 && <div className={difference < 0 ? 'good-text' : 'bad-text'}>{signedMoney(difference)} face ao base</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <ResponsiveContainer width="100%" height={300}>
          <LineChart data={debtChart} margin={{ top: 20, right: 16, bottom: 0, left: 8 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="month" ticks={yearTicks(months)} tickFormatter={yearTick} tickLine={false} />
            <YAxis tickFormatter={moneyTick} tickLine={false} axisLine={false} width={64} />
            <Tooltip content={monthTooltip(false)} />
            {scenarios.length > 1 && <Legend itemSorter={null} />}
            {scenarios.map((s) => (
              <Line key={s.scenario.id} type="monotone" dataKey={s.scenario.id} name={scenarios.length > 1 ? s.scenario.name : 'Dívida'} stroke={s.color} strokeWidth={2} dot={false} isAnimationActive={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </Card>

      <Card title="Juros e capital em cada ano" hint={`O que se paga ao banco por ano no cenário ${chosen.scenario.name}: os juros são custo, o capital baixa a dívida.`}>
        <ResponsiveContainer width="100%" height={280}>
          <BarChart data={yearly} margin={{ top: 8, right: 16, bottom: 0, left: 8 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="year" tickLine={false} interval="preserveStartEnd" minTickGap={24} />
            <YAxis tickFormatter={moneyTick} tickLine={false} axisLine={false} width={64} />
            <Tooltip cursor={{ fill: 'var(--surface-2)' }} content={(raw: unknown) => {
              const { active, label, payload } = raw as { active?: boolean; label?: string; payload?: { name?: string; value?: number; color?: string }[] };
              if (!active || !payload?.length) return null;
              return (
                <div className="chart-tooltip">
                  <strong>{label}</strong>
                  {payload.map((entry) => (
                    <div key={entry.name}><span><span className="dot" style={{ background: entry.color }} /> {entry.name}</span><span>{money(entry.value ?? 0)}</span></div>
                  ))}
                  <div><span>Total</span><strong>{money(payload.reduce((total, entry) => total + (entry.value ?? 0), 0))}</strong></div>
                </div>
              );
            }} />
            <Legend itemSorter={null} />
            <Bar dataKey="Juros" stackId="paid" fill={chartColor(1)} stroke="var(--surface)" strokeWidth={1} isAnimationActive={false} />
            <Bar dataKey="Capital" stackId="paid" fill={chartColor(0)} stroke="var(--surface)" strokeWidth={1} isAnimationActive={false} />
            {hasExtra && <Bar dataKey="Antes do prazo" stackId="paid" fill={chartColor(2)} stroke="var(--surface)" strokeWidth={1} isAnimationActive={false} />}
          </BarChart>
        </ResponsiveContainer>
      </Card>
    </>
  );
}
