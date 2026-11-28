import { mdiBackupRestore, mdiCalendarCheckOutline, mdiChevronLeft, mdiChevronRight, mdiClose, mdiContentSaveOutline, mdiEyeOffOutline, mdiEyeOutline, mdiLockOpenVariantOutline, mdiPlus } from '@mdi/js';
import { useRef, useState } from 'react';
import { lastClosedMonth, nextMonthToClose, type MonthResult } from '../../domain/engine';
import { eventOnlyCategories, itemNames, plannedItems } from '../../domain/items';
import { addMonths, isMonth, type Month } from '../../domain/month';
import { closeMonth, reopenLastMonth, setForecast, updateClosedMonth, type MonthItems } from '../../domain/operations';
import type { Category, MonthItem, MonthRecord } from '../../domain/schema';
import { Button, Card, ConfirmButton, MonthInput, NumberInput } from '../components/ui';
import { money, moneyExact, monthLabel, percent, round2, signedMoney } from '../format';
import { currentMonth, goTo, GROUP_LABELS, OTHER_ITEMS } from '../helpers';
import { useData } from '../store';

type Mode = 'closed' | 'closable' | 'forecast';

export function MonthScreen({ month: requested }: { month?: Month }) {
  const { data, projection, baseScenarioId } = useData();
  const results = projection(baseScenarioId);
  const lastClosed = lastClosedMonth(data);
  const next = nextMonthToClose(data);
  const month = requested ?? next ?? currentMonth();
  const index = results.findIndex((r) => r.month === month);
  const result = index >= 0 ? results[index] : undefined;
  const record = data.months.find((m) => m.month === month);
  const first = results[0]?.month;
  const beforeHistory = lastClosed !== undefined && !record?.closed && month < (next ?? month);
  const afterHorizon = month > data.settings.horizon && !record;
  const mode: Mode = record?.closed ? 'closed' : !lastClosed || month === next ? 'closable' : 'forecast';

  const badge = mode === 'closed'
    ? <span className="badge good">Fechado</span>
    : record ? <span className="badge warn">Previsão ajustada</span> : <span className="badge">Previsão</span>;

  return (
    <>
      <header className="page-header">
        <div>
          <h1>{monthLabel(month)} {badge}</h1>
          <p>
            {mode === 'closed' && 'Valores reais. Pode corrigi-los a qualquer momento.'}
            {mode === 'closable' && 'Confirme os valores reais e o saldo da conta para fechar o mês.'}
            {mode === 'forecast' && 'Mês futuro: os valores vêm dos pressupostos. O que alterar aqui vale só para este mês.'}
          </p>
        </div>
        <div className="toolbar">
          <Button icon={mdiChevronLeft} onClick={() => goTo(`mes/${addMonths(month, -1)}`)} disabled={first !== undefined && month <= first}>Anterior</Button>
          <MonthInput label="Mês" value={month} min={first} max={data.settings.horizon} onChange={(value) => { if (isMonth(value)) goTo(`mes/${value}`); }} />
          <Button icon={mdiChevronRight} onClick={() => goTo(`mes/${addMonths(month, 1)}`)} disabled={month >= data.settings.horizon}>Seguinte</Button>
        </div>
      </header>
      {beforeHistory || afterHorizon ? (
        <Card><p className="empty">{beforeHistory ? 'Este mês é anterior ao início do histórico.' : 'Este mês fica depois do horizonte da projeção. Pode alargar o horizonte no ecrã Dados.'}</p></Card>
      ) : (
        <MonthForm
          key={`${month}-${data.revision}`}
          month={month}
          mode={mode}
          record={record}
          result={result}
          previousCash={index > 0 ? results[index - 1]!.balances[data.assets.find((a) => a.kind === 'cash')?.id ?? ''] : undefined}
          isLastClosed={month === lastClosed}
        />
      )}
    </>
  );
}

interface FormProps {
  month: Month;
  mode: Mode;
  record: MonthRecord | undefined;
  result: MonthResult | undefined;
  previousCash: number | undefined;
  isLastClosed: boolean;
}

type Values = Record<string, number | undefined>;

interface Line {
  key: number;
  name: string;
  amount: number | undefined;
}

/** Lines worth saving: those with an amount, and none at all when no line has a name. */
const savedItems = (lines: Line[]): MonthItem[] => {
  const kept = lines.filter((line) => (line.amount ?? 0) !== 0);
  if (kept.every((line) => line.name.trim() === '')) return [];
  return kept.map((line) => ({ name: line.name.trim() || OTHER_ITEMS, amount: line.amount! }));
};

function MonthForm({ month, mode, record, result, previousCash, isLastClosed }: FormProps) {
  const { data, update, saving, baseScenarioId } = useData();
  const cash = data.assets.find((a) => a.kind === 'cash');
  // A closed month is compared with the plan kept when it was closed, not with today's rules.
  const plan = mode === 'closed' ? result?.planned : result?.budget;
  const budget = (id: string) => plan?.[id] ?? 0;

  const [amounts, setAmounts] = useState<Values>(() =>
    Object.fromEntries(data.categories.map((c) => {
      const value = result?.amounts[c.id] ?? record?.amounts[c.id] ?? 0;
      return [c.id, value === 0 ? undefined : value];
    })));
  const nextKey = useRef(0);
  const [added, setAdded] = useState<number | null>(null);
  const itemised = data.categories.filter((c) => c.itemised);
  // What the plan gives each itemised category this month, to tell a forecast from a manual change.
  const defaultItems = (c: Category): MonthItem[] =>
    (mode === 'closed' ? [] : plannedItems(data, baseScenarioId, month, c.id, budget(c.id), OTHER_ITEMS));
  const [lines, setLines] = useState<Record<string, Line[]>>(() =>
    Object.fromEntries(itemised.map((c) => {
      const value = result?.amounts[c.id] ?? record?.amounts[c.id] ?? 0;
      const stored = record?.items?.[c.id]
        ?? (mode !== 'closed' && record?.amounts[c.id] === undefined ? defaultItems(c) : value !== 0 ? [{ name: '', amount: value }] : []);
      return [c.id, stored.map((item) => ({ key: nextKey.current++, ...item }))];
    })));
  const [balances, setBalances] = useState<Values>(() => (mode === 'closed' ? { ...record?.balances } : {}));
  const [note, setNote] = useState(record?.note ?? '');
  const [error, setError] = useState<string | null>(null);

  const amount = (id: string) =>
    (lines[id] ? round2(lines[id].reduce((sum, line) => sum + (line.amount ?? 0), 0)) : amounts[id] ?? 0);
  const setLine = (id: string, key: number, change: Partial<Line>) =>
    setLines((previous) => ({ ...previous, [id]: previous[id]!.map((line) => (line.key === key ? { ...line, ...change } : line)) }));
  const addLine = (id: string) => {
    const key = nextKey.current++;
    setAdded(key);
    setLines((previous) => ({ ...previous, [id]: [...previous[id]!, { key, name: '', amount: undefined }] }));
  };
  const allItems = (): MonthItems => Object.fromEntries(itemised.map((c) => [c.id, savedItems(lines[c.id]!)]));
  const total = (kind: Category['kind'], group?: Category['group']) =>
    data.categories.filter((c) => c.kind === kind && (group === undefined || c.group === group)).reduce((sum, c) => sum + amount(c.id), 0);
  const income = total('income');
  const expenses = total('expense');
  const invested = total('investment');
  const remaining = income - expenses - invested;
  const plannedCash = previousCash === undefined ? null : previousCash + remaining;
  const realCash = cash ? balances[cash.id] : undefined;
  const deviation = realCash !== undefined && plannedCash !== null ? realCash - plannedCash : null;
  const savingsRate = income !== 0 ? (remaining + invested) / income : null;
  const plannedExpenses = data.categories.filter((c) => c.kind === 'expense').reduce((sum, c) => sum + budget(c.id), 0);

  // Lines fed only by events (a yearly insurance, holiday pay) stay out of the months where nothing is due.
  const [idle] = useState(() => {
    const eventOnly = eventOnlyCategories(data, baseScenarioId);
    return new Set(data.categories.filter((c) => !c.itemised && !c.archived && eventOnly.has(c.id) && amount(c.id) === 0 && Math.abs(budget(c.id)) < 0.005).map((c) => c.id));
  });
  const [showIdle, setShowIdle] = useState(false);
  const visible = (c: Category) => (!c.archived || amount(c.id) !== 0 || Math.abs(budget(c.id)) >= 0.005) && (showIdle || !idle.has(c.id));
  const allAmounts = () => Object.fromEntries(data.categories.map((c) => [c.id, amount(c.id)]));
  const givenBalances = () => Object.fromEntries(Object.entries(balances).filter((entry): entry is [string, number] => entry[1] !== undefined));
  const cleanNote = note.trim() || undefined;

  const requireCash = (): boolean => {
    if (cash && balances[cash.id] === undefined) {
      setError(`Indique o saldo real de "${cash.name}" no fim do mês.`);
      return false;
    }
    setError(null);
    return true;
  };

  const close = () => {
    if (!requireCash()) return;
    void update((current) => closeMonth(current, month, { amounts: allAmounts(), balances: givenBalances(), items: allItems(), note: cleanNote }), `${monthLabel(month)} fechado.`);
  };
  const correct = () => {
    if (!requireCash()) return;
    void update((current) => updateClosedMonth(current, month, { amounts: allAmounts(), balances: givenBalances(), items: allItems(), note: cleanNote }), 'Correções guardadas.');
  };
  const saveForecast = () => {
    const items = allItems();
    // Lines that are not the plan's own are kept with their total, even when the total is the same.
    const renamed = (c: Category) => c.itemised === true && items[c.id]!.length > 0 && JSON.stringify(items[c.id]) !== JSON.stringify(defaultItems(c));
    const changed = data.categories.filter((c) => round2(amount(c.id)) !== round2(budget(c.id)) || renamed(c));
    const overrides = Object.fromEntries(changed.map((c) => [c.id, amount(c.id)]));
    const kept = Object.fromEntries(changed.filter((c) => c.itemised).map((c) => [c.id, items[c.id]!]));
    void update((current) => setForecast(current, month, overrides, cleanNote, kept), 'Previsão guardada.');
  };

  const entry = (category: Category) => {
    const planned = budget(category.id);
    const differs = mode !== 'closed' && round2(amount(category.id)) !== round2(planned);
    const off = mode === 'closed' && plan ? round2(amount(category.id) - planned) : 0;
    const name = (
      <div className="entry-name">
        <span>{category.name}{category.archived && <span className="badge" style={{ marginLeft: 8 }}>Arquivada</span>}</span>
        {(Math.abs(planned) >= 0.005 || differs) && (
          <span className="entry-plan">
            Plano: {moneyExact(planned)}{differs && ' (alterado neste mês)'}
            {off !== 0 && `, ${signedMoney(off)} face ao plano`}
          </span>
        )}
      </div>
    );
    const own = lines[category.id];
    if (!own) {
      return (
        <div className="entry" key={category.id}>
          {name}
          <NumberInput label={category.name} value={amounts[category.id]} placeholder="0" onChange={(value) => setAmounts((previous) => ({ ...previous, [category.id]: value }))} />
        </div>
      );
    }
    const listId = `names-${category.id}`;
    return (
      <div className="entry-group" key={category.id}>
        <div className="entry">
          {name}
          <span className="entry-total">{moneyExact(amount(category.id))}</span>
        </div>
        {own.map((line, index) => (
          <div className="entry-line" key={line.key}>
            <input type="text" list={listId} aria-label={`Descrição da linha ${index + 1} de ${category.name}`} placeholder="Descrição" maxLength={80}
              autoFocus={line.key === added} value={line.name} onChange={(event) => setLine(category.id, line.key, { name: event.target.value })} />
            <NumberInput label={`Valor da linha ${index + 1} de ${category.name}`} value={line.amount} placeholder="0" onChange={(value) => setLine(category.id, line.key, { amount: value })} />
            <Button variant="quiet" icon={mdiClose} onClick={() => setLines((previous) => ({ ...previous, [category.id]: previous[category.id]!.filter((l) => l.key !== line.key) }))}>Remover</Button>
          </div>
        ))}
        <datalist id={listId}>{itemNames(data, category.id).map((item) => <option key={item} value={item} />)}</datalist>
        <div className="entry-add"><Button variant="quiet" icon={mdiPlus} onClick={() => addLine(category.id)}>Adicionar linha</Button></div>
      </div>
    );
  };
  const section = (title: string, categories: Category[]) => {
    const shown = categories.filter(visible);
    if (shown.length === 0) return null;
    return (
      <>
        <h3>{title}</h3>
        {shown.map(entry)}
      </>
    );
  };
  const of = (kind: Category['kind'], group?: Category['group']) =>
    data.categories.filter((c) => c.kind === kind && (kind !== 'expense' || c.group === group));
  const line = (label: string, value: string, className = '') => (
    <div className={`summary-line ${className}`}><span>{label}</span><span>{value}</span></div>
  );

  return (
    <div className="month-grid">
      <Card>
        {data.categories.length === 0 && <p className="empty">Ainda não há categorias. Crie-as no ecrã Dados.</p>}
        {section('Rendimento', of('income'))}
        {section(`Despesas: ${GROUP_LABELS.needs}`, of('expense', 'needs'))}
        {section(`Despesas: ${GROUP_LABELS.wants}`, of('expense', 'wants'))}
        {section(`Despesas: ${GROUP_LABELS.extras}`, of('expense', 'extras'))}
        {section('Despesas: sem grupo', of('expense', undefined))}
        {section('Investimentos', of('investment'))}
        {idle.size > 0 && (
          <div className="entry-add">
            <Button variant="quiet" icon={showIdle ? mdiEyeOffOutline : mdiEyeOutline} onClick={() => setShowIdle(!showIdle)}>
              {showIdle ? 'Esconder as linhas sem plano neste mês' : 'Mostrar as linhas sem plano neste mês'}
            </Button>
          </div>
        )}
      </Card>

      <div className="sticky">
        <Card title="Resumo">
          {line('Rendimento', money(income))}
          {line(GROUP_LABELS.needs, money(total('expense', 'needs')))}
          {line(GROUP_LABELS.wants, money(total('expense', 'wants')))}
          {line(GROUP_LABELS.extras, money(total('expense', 'extras')))}
          {line('Despesas', money(expenses), 'strong')}
          {mode !== 'forecast' && plan && Math.abs(plannedExpenses) >= 0.005 && (
            <div className="summary-line">
              <span>Despesas face ao plano</span>
              <span className={expenses - plannedExpenses > 0.5 ? 'bad-text' : expenses - plannedExpenses < -0.5 ? 'good-text' : ''}>{signedMoney(expenses - plannedExpenses)}</span>
            </div>
          )}
          {line('Investido', money(invested))}
          {line('Sobra na conta', signedMoney(remaining), 'strong')}
          {line('Taxa de poupança', percent(savingsRate))}
          {plannedCash !== null && line('Saldo esperado da conta', money(plannedCash))}
          {deviation !== null && (
            <div className="summary-line"><span>Diferença por explicar</span><span className={deviation < -0.5 ? 'bad-text' : ''}>{signedMoney(deviation)}</span></div>
          )}
        </Card>

        {mode !== 'forecast' && (
          <Card title="Saldos no fim do mês" hint="O saldo da conta é obrigatório. Sem valor, os investimentos são calculados.">
            {data.assets.map((asset) => (
              <div className="entry" key={asset.id}>
                <div className="entry-name">
                  <span>{asset.name}</span>
                  {result && mode !== 'closed' && <span className="entry-plan">Esperado: {money(result.balances[asset.id] ?? 0)}</span>}
                </div>
                <NumberInput
                  label={`Saldo de ${asset.name}`}
                  value={balances[asset.id]}
                  placeholder={asset.kind === 'cash' ? 'Obrigatório' : 'Calculado'}
                  onChange={(value) => setBalances((previous) => ({ ...previous, [asset.id]: value }))}
                />
              </div>
            ))}
          </Card>
        )}

        <Card title="Nota">
          <textarea aria-label="Nota do mês" value={note} maxLength={2000} placeholder="Algo a lembrar sobre este mês." onChange={(event) => setNote(event.target.value)} />
          {error && <p className="form-error">{error}</p>}
          <div className="toolbar" style={{ marginTop: 12 }}>
            {mode === 'closed' && <Button variant="primary" icon={mdiContentSaveOutline} onClick={correct} disabled={saving}>Guardar correções</Button>}
            {mode === 'closed' && isLastClosed && (
              <ConfirmButton icon={mdiLockOpenVariantOutline} confirmLabel="Reabrir e apagar os saldos reais" onConfirm={() => void update(reopenLastMonth, `${monthLabel(month)} reaberto.`)} disabled={saving}>
                Reabrir mês
              </ConfirmButton>
            )}
            {mode === 'closable' && <Button variant="primary" icon={mdiCalendarCheckOutline} onClick={close} disabled={saving || data.categories.length === 0}>Fechar mês</Button>}
            {mode !== 'closed' && <Button icon={mdiContentSaveOutline} variant={mode === 'forecast' ? 'primary' : 'secondary'} onClick={saveForecast} disabled={saving}>Guardar previsão</Button>}
            {mode !== 'closed' && record && (
              <ConfirmButton icon={mdiBackupRestore} confirmLabel="Apagar os ajustes deste mês" onConfirm={() => void update((current) => setForecast(current, month, {}), 'Mês reposto pelos pressupostos.')} disabled={saving}>
                Repor plano
              </ConfirmButton>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
