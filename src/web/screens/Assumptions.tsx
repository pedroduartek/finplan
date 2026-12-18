import { mdiDeleteOutline, mdiPencilOutline, mdiPlus } from '@mdi/js';
import { useState } from 'react';
import { annualisedReturn } from '../../domain/analysis';
import { nextMonthToClose } from '../../domain/engine';
import { isMonth, type Month } from '../../domain/month';
import { newId } from '../../domain/operations';
import type { AssetGrowth, FinplanData, PlannedEvent, Rule, Scenario } from '../../domain/schema';
import { Button, Card, ConfirmButton, Empty, Field, reveal, MonthInput, NumberInput, TextInput } from '../components/ui';
import { MONTH_NAMES, moneyExact, monthShort, percent } from '../format';
import { assetName, categoryName, changeScenario, currentMonth } from '../helpers';
import { useData } from '../store';

interface SectionProps {
  data: FinplanData;
  scenario: Scenario;
  parent: Scenario | undefined;
  defaultFrom: Month;
  save: (change: (scenario: Scenario) => Scenario, message: string) => Promise<boolean>;
  saving: boolean;
}

const inheritedBadge = <span className="badge">Herdado do base</span>;
const changedBadge = <span className="badge accent">Alterado neste cenário</span>;

export function Assumptions() {
  const { data, update, saving, baseScenarioId } = useData();
  const [selectedId, setSelectedId] = useState(baseScenarioId);
  const [newName, setNewName] = useState<string | null>(null);
  const scenario = data.scenarios.find((s) => s.id === selectedId) ?? data.scenarios[0]!;
  const parent = scenario.parentId ? data.scenarios.find((s) => s.id === scenario.parentId) : undefined;
  const isBase = scenario.id === baseScenarioId;

  const save: SectionProps['save'] = (change, message) => update((current) => changeScenario(current, scenario.id, change), message);
  const create = () => {
    const name = newName?.trim();
    if (!name) return;
    const id = newId('scenario');
    void update(
      (current) => ({ ...current, scenarios: [...current.scenarios, { id, name, parentId: baseScenarioId, rules: [], events: [], assetGrowth: [] }] }),
      `Cenário "${name}" criado.`,
    ).then((saved) => { if (saved) { setSelectedId(id); setNewName(null); } });
  };
  const props: SectionProps = { data, scenario, parent, defaultFrom: nextMonthToClose(data) ?? currentMonth(), save, saving };

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Pressupostos</h1>
          <p>O que se espera do futuro. Nada aqui altera os meses já fechados.</p>
        </div>
        {newName === null
          ? <Button icon={mdiPlus} onClick={() => setNewName('')}>Novo cenário</Button>
          : (
            <form className="toolbar" onSubmit={(event) => { event.preventDefault(); create(); }}>
              <input type="text" aria-label="Nome do novo cenário" placeholder="Nome do cenário" maxLength={80} autoFocus value={newName} onChange={(event) => setNewName(event.target.value)} />
              <Button type="submit" variant="primary" disabled={saving || !newName.trim()}>Criar</Button>
              <Button variant="quiet" onClick={() => setNewName(null)}>Cancelar</Button>
            </form>
          )}
      </header>

      <div className="tabs" role="tablist">
        {data.scenarios.map((s) => (
          <button key={s.id} type="button" role="tab" aria-selected={s.id === scenario.id} className={`tab ${s.id === scenario.id ? 'on' : ''}`} onClick={() => setSelectedId(s.id)}>
            {s.name}
          </button>
        ))}
      </div>

      <Card>
        <div className="form-row">
          <Field label="Nome do cenário">
            <TextInput key={scenario.id} label="Nome do cenário" value={scenario.name} width={260} onCommit={(name) => void save((s) => ({ ...s, name }), 'Nome alterado.')} />
          </Field>
          {!isBase && (
            <ConfirmButton icon={mdiDeleteOutline} confirmLabel="Apagar este cenário" disabled={saving}
              onConfirm={() => void update((current) => ({ ...current, scenarios: current.scenarios.filter((s) => s.id !== scenario.id) }), 'Cenário apagado.').then(() => setSelectedId(baseScenarioId))}>
              Apagar cenário
            </ConfirmButton>
          )}
        </div>
        <p className="hint" style={{ marginTop: 10 }}>
          {isBase
            ? 'O cenário base é o plano principal. Os outros cenários partem dele e guardam só as diferenças.'
            : `Este cenário parte de "${parent?.name ?? 'base'}": herda tudo e guarda só o que for alterado aqui.`}
        </p>
      </Card>

      <RulesSection key={`rules-${scenario.id}`} {...props} />
      <EventsSection key={`events-${scenario.id}`} {...props} />
      <GrowthSection key={`growth-${scenario.id}`} {...props} />
    </>
  );
}

type RuleDraft = { id?: string; categoryId: string; from: string; monthlyAmount?: number; annualGrowth?: number; growsWithInflation?: boolean };

const growthText = (rule: Rule): string => {
  if (rule.growsWithInflation) return rule.annualGrowth ? `Inflação mais ${percent(rule.annualGrowth, 2)}` : 'Inflação';
  return rule.annualGrowth === undefined ? 'Mantém a taxa' : percent(rule.annualGrowth, 2);
};

function RulesSection({ data, scenario, parent, defaultFrom, save, saving }: SectionProps) {
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = (rule: { categoryId: string; from: string }) => `${rule.categoryId}|${rule.from}`;
  const ownKeys = new Set(scenario.rules.map(key));
  const parentKeys = new Set((parent?.rules ?? []).map(key));
  const order = new Map(data.categories.map((c, index) => [c.id, index]));
  const rows = [
    ...(parent?.rules ?? []).filter((rule) => !ownKeys.has(key(rule))).map((rule) => ({ rule, own: false })),
    ...scenario.rules.map((rule) => ({ rule, own: true })),
  ].sort((a, b) => (order.get(a.rule.categoryId) ?? 0) - (order.get(b.rule.categoryId) ?? 0) || (a.rule.from < b.rule.from ? -1 : 1));

  const submit = () => {
    if (!draft) return;
    if (!draft.categoryId || !isMonth(draft.from)) return setError('Escolha a categoria e o mês de início.');
    const linked = draft.growsWithInflation === true;
    if (!linked && draft.monthlyAmount === undefined && draft.annualGrowth === undefined) return setError('Indique o valor mensal, o crescimento anual, ou ambos.');
    const rule: Rule = {
      id: draft.id ?? newId('rule'),
      categoryId: draft.categoryId,
      from: draft.from,
      ...(draft.monthlyAmount !== undefined ? { monthlyAmount: draft.monthlyAmount } : {}),
      ...(draft.annualGrowth !== undefined && !(linked && draft.annualGrowth === 0) ? { annualGrowth: draft.annualGrowth } : {}),
      // A fixed rate says so, or it would be added to the inflation of an earlier rule.
      ...(linked ? { growsWithInflation: true } : draft.annualGrowth !== undefined ? { growsWithInflation: false } : {}),
    };
    setError(null);
    void save((s) => ({ ...s, rules: [...s.rules.filter((r) => r.id !== rule.id && key(r) !== key(rule)), rule] }), 'Regra guardada.')
      .then((saved) => { if (saved) setDraft(null); });
  };

  return (
    <Card
      title="Orçamento mensal"
      hint="Cada regra fixa o valor mensal de uma categoria a partir de um mês. O crescimento é aplicado em cada janeiro seguinte, ou em fevereiro numa categoria recebida no mês seguinte (ecrã Dados). Para mudar o ritmo a meio, acrescente uma regra só com o novo crescimento. Uma categoria pode acompanhar a inflação definida no ecrã Dados."
      actions={<Button icon={mdiPlus} onClick={() => { setError(null); setDraft({ categoryId: data.categories[0]?.id ?? '', from: defaultFrom }); }} disabled={data.categories.length === 0}>Nova regra</Button>}
    >
      {rows.length === 0 ? <Empty>Sem regras. Sem elas, os meses futuros ficam a zero.</Empty> : (
        <div className="table-scroll">
          <table>
            <thead><tr><th>Categoria</th><th>Desde</th><th className="num">Valor mensal</th><th className="num">Crescimento anual</th><th /><th /></tr></thead>
            <tbody>
              {rows.map(({ rule, own }) => (
                <tr key={`${own}-${rule.id}`} className={own ? '' : 'muted'}>
                  <td>{categoryName(data, rule.categoryId)}</td>
                  <td>{monthShort(rule.from)}</td>
                  <td className="num">{rule.monthlyAmount === undefined ? 'Mantém o valor' : moneyExact(rule.monthlyAmount)}</td>
                  <td className="num">{growthText(rule)}</td>
                  <td>{!own ? inheritedBadge : parentKeys.has(key(rule)) ? changedBadge : null}</td>
                  <td className="actions">
                    <Button variant="quiet" icon={mdiPencilOutline} onClick={() => { setError(null); setDraft(own ? { ...rule } : { categoryId: rule.categoryId, from: rule.from, monthlyAmount: rule.monthlyAmount, annualGrowth: rule.annualGrowth, growsWithInflation: rule.growsWithInflation }); }}>
                      {own ? 'Editar' : 'Alterar neste cenário'}
                    </Button>
                    {own && (
                      <ConfirmButton icon={mdiDeleteOutline} confirmLabel="Apagar regra" disabled={saving} onConfirm={() => void save((s) => ({ ...s, rules: s.rules.filter((r) => r.id !== rule.id) }), 'Regra apagada.')}>
                        Apagar
                      </ConfirmButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {draft && (
        <form ref={reveal} className="form-box" onSubmit={(event) => { event.preventDefault(); submit(); }}>
          <div className="form-row">
            <Field label="Categoria">
              <select value={draft.categoryId} onChange={(event) => setDraft({ ...draft, categoryId: event.target.value })}>
                {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Desde"><MonthInput label="Desde" value={draft.from} onChange={(from) => setDraft({ ...draft, from })} /></Field>
            <Field label="Valor mensal"><NumberInput label="Valor mensal" value={draft.monthlyAmount} placeholder="Mantém" onChange={(monthlyAmount) => setDraft({ ...draft, monthlyAmount })} /></Field>
            <Field label="Crescimento">
              <select aria-label="Tipo de crescimento" value={draft.growsWithInflation ? 'inflation' : 'fixed'} onChange={(event) => setDraft({ ...draft, growsWithInflation: event.target.value === 'inflation' })}>
                <option value="fixed">Taxa fixa</option>
                <option value="inflation">Acompanha a inflação</option>
              </select>
            </Field>
            <Field label={draft.growsWithInflation ? 'Acima da inflação' : 'Crescimento anual'}>
              <NumberInput label={draft.growsWithInflation ? 'Acima da inflação' : 'Crescimento anual'} width="narrow" scale={100} suffix="%" value={draft.annualGrowth} placeholder={draft.growsWithInflation ? 'Nada' : 'Mantém'} onChange={(annualGrowth) => setDraft({ ...draft, annualGrowth })} />
            </Field>
            <Button type="submit" variant="primary" disabled={saving}>Guardar regra</Button>
            <Button variant="quiet" onClick={() => setDraft(null)}>Cancelar</Button>
          </div>
          {error && <p className="form-error">{error}</p>}
        </form>
      )}
    </Card>
  );
}

type EventDraft = Omit<PlannedEvent, 'id' | 'amount' | 'monthsOfYear'> & { id?: string; amount?: number; monthsOfYear: number[] };

const eventTiming = (event: PlannedEvent): string => {
  if (event.recurrence === 'once') return `Uma vez, em ${monthShort(event.from)}`;
  const months = (event.monthsOfYear ?? []).slice().sort((a, b) => a - b).map((m) => MONTH_NAMES[m - 1]!.slice(0, 3)).join(', ');
  return `Todos os anos em ${months}, desde ${monthShort(event.from)}${event.until ? ` até ${monthShort(event.until)}` : ''}`;
};

function EventsSection({ data, scenario, parent, defaultFrom, save, saving }: SectionProps) {
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const disabled = new Set(scenario.disabledEventIds ?? []);
  const rows = [
    ...(parent?.events ?? []).map((event) => ({ event, own: false })),
    ...scenario.events.map((event) => ({ event, own: true })),
  ];

  const submit = () => {
    if (!draft) return;
    const name = draft.name.trim();
    if (!name || !draft.categoryId || !isMonth(draft.from)) return setError('Indique o nome, a categoria e o mês.');
    if (draft.amount === undefined && !draft.basedOnCategoryId) return setError('Indique o valor.');
    if (draft.recurrence === 'yearly' && draft.monthsOfYear.length === 0) return setError('Escolha pelo menos um mês do ano.');
    if (draft.recurrence === 'yearly' && draft.until && (!isMonth(draft.until) || draft.until < draft.from)) return setError('O fim não pode ser anterior ao início.');
    const event: PlannedEvent = {
      id: draft.id ?? newId('event'),
      name,
      categoryId: draft.categoryId,
      amount: draft.amount ?? 0,
      recurrence: draft.recurrence,
      from: draft.from,
      ...(draft.basedOnCategoryId ? { basedOnCategoryId: draft.basedOnCategoryId } : {}),
      ...(draft.recurrence === 'yearly' ? { monthsOfYear: draft.monthsOfYear.slice().sort((a, b) => a - b) } : {}),
      ...(draft.recurrence === 'yearly' && draft.until ? { until: draft.until } : {}),
    };
    setError(null);
    void save((s) => ({ ...s, events: s.events.some((e) => e.id === event.id) ? s.events.map((e) => (e.id === event.id ? event : e)) : [...s.events, event] }), 'Evento guardado.')
      .then((saved) => { if (saved) setDraft(null); });
  };
  const toggle = (eventId: string) =>
    void save((s) => {
      const current = s.disabledEventIds ?? [];
      const next = current.includes(eventId) ? current.filter((id) => id !== eventId) : [...current, eventId];
      return { ...s, disabledEventIds: next };
    }, disabled.has(eventId) ? 'Evento ativado neste cenário.' : 'Evento desativado neste cenário.');
  const blank = (): EventDraft => ({ name: '', categoryId: data.categories[0]?.id ?? '', recurrence: 'yearly', from: defaultFrom, monthsOfYear: [] });

  return (
    <Card
      title="Eventos"
      hint="Valores que caem em meses específicos e se somam ao orçamento mensal: subsídios, seguros anuais, uma compra grande."
      actions={<Button icon={mdiPlus} onClick={() => { setError(null); setDraft(blank()); }} disabled={data.categories.length === 0}>Novo evento</Button>}
    >
      {rows.length === 0 ? <Empty>Sem eventos.</Empty> : (
        <div className="table-scroll">
          <table>
            <thead><tr><th>Evento</th><th>Categoria</th><th className="num">Valor</th><th>Quando</th><th /><th /></tr></thead>
            <tbody>
              {rows.map(({ event, own }) => {
                const off = !own && disabled.has(event.id);
                return (
                  <tr key={`${own}-${event.id}`} className={own ? '' : 'muted'}>
                    <td>{event.name}</td>
                    <td>{categoryName(data, event.categoryId)}</td>
                    <td className="num">
                      {moneyExact(event.amount)}
                      {event.basedOnCategoryId && <div className="muted-text">mais o valor mensal de {categoryName(data, event.basedOnCategoryId)}</div>}
                    </td>
                    <td>{eventTiming(event)}</td>
                    <td>{own ? null : off ? <span className="badge warn">Desativado neste cenário</span> : inheritedBadge}</td>
                    <td className="actions">
                      {own ? (
                        <>
                          <Button variant="quiet" icon={mdiPencilOutline} onClick={() => { setError(null); setDraft({ ...event, monthsOfYear: event.monthsOfYear ?? [] }); }}>Editar</Button>
                          <ConfirmButton icon={mdiDeleteOutline} confirmLabel="Apagar evento" disabled={saving} onConfirm={() => void save((s) => ({ ...s, events: s.events.filter((e) => e.id !== event.id) }), 'Evento apagado.')}>
                            Apagar
                          </ConfirmButton>
                        </>
                      ) : (
                        <Button variant="quiet" onClick={() => toggle(event.id)} disabled={saving}>{off ? 'Ativar' : 'Desativar neste cenário'}</Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {draft && (
        <form ref={reveal} className="form-box" onSubmit={(event) => { event.preventDefault(); submit(); }}>
          <div className="form-row">
            <Field label="Nome"><input type="text" aria-label="Nome do evento" maxLength={80} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></Field>
            <Field label="Categoria">
              <select value={draft.categoryId} onChange={(event) => setDraft({ ...draft, categoryId: event.target.value })}>
                {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Valor"><NumberInput label="Valor" value={draft.amount} placeholder="0" onChange={(amount) => setDraft({ ...draft, amount })} /></Field>
            <Field label="Somar o valor mensal de">
              <select value={draft.basedOnCategoryId ?? ''} onChange={(event) => setDraft({ ...draft, basedOnCategoryId: event.target.value || undefined })}>
                <option value="">Nenhuma categoria</option>
                {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
          </div>
          <div className="form-row" style={{ marginTop: 12 }}>
            <Field label="Repetição">
              <select value={draft.recurrence} onChange={(event) => setDraft({ ...draft, recurrence: event.target.value as PlannedEvent['recurrence'] })}>
                <option value="yearly">Todos os anos</option>
                <option value="once">Uma vez</option>
              </select>
            </Field>
            <Field label={draft.recurrence === 'once' ? 'Mês' : 'Desde'}><MonthInput label="Início" value={draft.from} onChange={(from) => setDraft({ ...draft, from })} /></Field>
            {draft.recurrence === 'yearly' && (
              <>
                <Field label="Até (opcional)"><MonthInput label="Fim" optional value={draft.until ?? ''} onChange={(until) => setDraft({ ...draft, until: until || undefined })} /></Field>
                <div className="field">
                  <span className="field-label">Meses do ano</span>
                  <div className="checks">
                    {MONTH_NAMES.map((name, index) => {
                      const number = index + 1;
                      const on = draft.monthsOfYear.includes(number);
                      return (
                        <label key={name} className="check">
                          <input type="checkbox" checked={on} onChange={() => setDraft({ ...draft, monthsOfYear: on ? draft.monthsOfYear.filter((m) => m !== number) : [...draft.monthsOfYear, number] })} />
                          {name}
                        </label>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
          <div className="toolbar" style={{ marginTop: 12 }}>
            <Button type="submit" variant="primary" disabled={saving}>Guardar evento</Button>
            <Button variant="quiet" onClick={() => setDraft(null)}>Cancelar</Button>
          </div>
          {error && <p className="form-error">{error}</p>}
        </form>
      )}
    </Card>
  );
}

type GrowthDraft = { id?: string; assetId: string; from: string; annualRate?: number; compounding: AssetGrowth['compounding'] };

function GrowthSection({ data, scenario, parent, defaultFrom, save, saving }: SectionProps) {
  const { projection, baseScenarioId } = useData();
  const realReturn = (assetId: string): string => {
    const real = annualisedReturn(data, projection(baseScenarioId), assetId);
    if (!real) return 'Sem saldos registados';
    return real.months < 12 ? 'Menos de um ano de saldos' : `${percent(real.rate, 2)} por ano, em ${real.months} meses`;
  };
  const [draft, setDraft] = useState<GrowthDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const investments = data.assets.filter((a) => a.kind === 'investment');
  const key = (item: { assetId: string; from: string }) => `${item.assetId}|${item.from}`;
  const ownKeys = new Set(scenario.assetGrowth.map(key));
  const parentKeys = new Set((parent?.assetGrowth ?? []).map(key));
  const order = new Map(data.assets.map((a, index) => [a.id, index]));
  const rows = [
    ...(parent?.assetGrowth ?? []).filter((item) => !ownKeys.has(key(item))).map((item) => ({ item, own: false })),
    ...scenario.assetGrowth.map((item) => ({ item, own: true })),
  ].sort((a, b) => (order.get(a.item.assetId) ?? 0) - (order.get(b.item.assetId) ?? 0) || (a.item.from < b.item.from ? -1 : 1));

  const submit = () => {
    if (!draft) return;
    if (!draft.assetId || !isMonth(draft.from)) return setError('Escolha o investimento e o mês de início.');
    if (draft.annualRate === undefined) return setError('Indique a taxa anual.');
    const item: AssetGrowth = { id: draft.id ?? newId('growth'), assetId: draft.assetId, from: draft.from, annualRate: draft.annualRate, compounding: draft.compounding };
    setError(null);
    void save((s) => ({ ...s, assetGrowth: [...s.assetGrowth.filter((g) => g.id !== item.id && key(g) !== key(item)), item] }), 'Rendimento guardado.')
      .then((saved) => { if (saved) setDraft(null); });
  };

  return (
    <Card
      title="Rendimento dos investimentos"
      hint="A taxa anual esperada de cada investimento a partir de um mês. Pode ser aplicada de uma vez em dezembro ou repartida por todos os meses. Ao lado, o que o investimento rendeu de facto, pelos saldos dos meses fechados."
      actions={<Button icon={mdiPlus} onClick={() => { setError(null); setDraft({ assetId: investments[0]?.id ?? '', from: defaultFrom, compounding: 'monthly' }); }} disabled={investments.length === 0}>Nova taxa</Button>}
    >
      {rows.length === 0 ? <Empty>Sem taxas: os investimentos crescem só com as entregas.</Empty> : (
        <div className="table-scroll">
          <table>
            <thead><tr><th>Investimento</th><th>Desde</th><th className="num">Taxa anual</th><th>Aplicação</th><th>Rendimento real até hoje</th><th /><th /></tr></thead>
            <tbody>
              {rows.map(({ item, own }) => (
                <tr key={`${own}-${item.id}`} className={own ? '' : 'muted'}>
                  <td>{assetName(data, item.assetId)}</td>
                  <td>{monthShort(item.from)}</td>
                  <td className="num">{percent(item.annualRate, 2)}</td>
                  <td>{item.compounding === 'yearly' ? 'De uma vez, em dezembro' : 'Repartida por todos os meses'}</td>
                  <td className="muted-text">{realReturn(item.assetId)}</td>
                  <td>{!own ? inheritedBadge : parentKeys.has(key(item)) ? changedBadge : null}</td>
                  <td className="actions">
                    <Button variant="quiet" icon={mdiPencilOutline} onClick={() => { setError(null); setDraft(own ? { ...item } : { assetId: item.assetId, from: item.from, annualRate: item.annualRate, compounding: item.compounding }); }}>
                      {own ? 'Editar' : 'Alterar neste cenário'}
                    </Button>
                    {own && (
                      <ConfirmButton icon={mdiDeleteOutline} confirmLabel="Apagar taxa" disabled={saving} onConfirm={() => void save((s) => ({ ...s, assetGrowth: s.assetGrowth.filter((g) => g.id !== item.id) }), 'Taxa apagada.')}>
                        Apagar
                      </ConfirmButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {draft && (
        <form ref={reveal} className="form-box" onSubmit={(event) => { event.preventDefault(); submit(); }}>
          <div className="form-row">
            <Field label="Investimento">
              <select value={draft.assetId} onChange={(event) => setDraft({ ...draft, assetId: event.target.value })}>
                {investments.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
            <Field label="Desde"><MonthInput label="Desde" value={draft.from} onChange={(from) => setDraft({ ...draft, from })} /></Field>
            <Field label="Taxa anual"><NumberInput label="Taxa anual" width="narrow" scale={100} suffix="%" value={draft.annualRate} onChange={(annualRate) => setDraft({ ...draft, annualRate })} /></Field>
            <Field label="Aplicação">
              <select value={draft.compounding} onChange={(event) => setDraft({ ...draft, compounding: event.target.value as AssetGrowth['compounding'] })}>
                <option value="monthly">Repartida por todos os meses</option>
                <option value="yearly">De uma vez, em dezembro</option>
              </select>
            </Field>
            <Button type="submit" variant="primary" disabled={saving}>Guardar taxa</Button>
            <Button variant="quiet" onClick={() => setDraft(null)}>Cancelar</Button>
          </div>
          {error && <p className="form-error">{error}</p>}
        </form>
      )}
    </Card>
  );
}
