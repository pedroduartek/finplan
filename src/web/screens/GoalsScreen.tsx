import { useState } from 'react';
import { mdiDeleteOutline, mdiPencilOutline, mdiPlus } from '@mdi/js';
import { goalStatus, type GoalStatus } from '../../domain/analysis';
import { newId } from '../../domain/operations';
import type { FinplanData, Goal } from '../../domain/schema';
import { Button, Card, ConfirmButton, Empty, Field, MonthInput, NumberInput, ProgressBar, reveal } from '../components/ui';
import { money, monthLabel } from '../format';
import { assetName } from '../helpers';
import { useData } from '../store';

const KIND_NAMES: Record<Goal['kind'], string> = {
  netWorth: 'Património financeiro',
  asset: 'Saldo de uma conta ou investimento',
  emergency: 'Fundo de emergência',
};

const forecastText = (status: GoalStatus): string => {
  if (status.target === null) return 'Sem meses fechados para calcular.';
  if (status.progress !== null && status.progress >= 1) return 'Atingido.';
  return status.reachedMonth ? `Previsto para ${monthLabel(status.reachedMonth)}.` : 'Não é atingido até ao fim da projeção.';
};

export function goalSubject(data: FinplanData, goal: Goal): string {
  if (goal.kind === 'netWorth') return 'Património financeiro';
  if (goal.kind === 'asset') return assetName(data, goal.assetId ?? '');
  return `Conta, ${goal.months} meses de despesas`;
}

export function GoalProgress({ data, goal, status }: { data: FinplanData; goal: Goal; status: GoalStatus }) {
  return (
    <>
      <div className="goal-head">
        <span><strong>{goal.name}</strong> <span className="muted-text">{goalSubject(data, goal)}</span></span>
        <span className="goal-figures">
          {status.current === null || status.target === null ? 'Sem dados' : `${money(status.current)} de ${money(status.target)}`}
        </span>
      </div>
      {status.progress !== null && <ProgressBar value={status.progress} label={goal.name} />}
      <span className="muted-text">
        {forecastText(status)}
        {goal.by && ` Objetivo: até ${monthLabel(goal.by)}.`}
        {status.onTime !== null && <> <span className={`badge ${status.onTime ? 'good' : 'warn'}`}>{status.onTime ? 'A tempo' : 'Depois da data'}</span></>}
      </span>
    </>
  );
}

interface Draft {
  id?: string;
  name: string;
  kind: Goal['kind'];
  assetId: string;
  amount: number | undefined;
  months: number | undefined;
  by: string;
}

export function GoalsScreen() {
  const { data, update, saving, projection, baseScenarioId } = useData();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const goals = data.goals ?? [];
  const others = data.scenarios.filter((s) => s.id !== baseScenarioId);

  const open = (goal?: Goal) => {
    setError(null);
    setDraft(goal
      ? { id: goal.id, name: goal.name, kind: goal.kind, assetId: goal.assetId ?? data.assets[0]?.id ?? '', amount: goal.amount, months: goal.months, by: goal.by ?? '' }
      : { name: '', kind: 'netWorth', assetId: data.assets[0]?.id ?? '', amount: undefined, months: 6, by: '' });
  };

  const submit = () => {
    if (!draft) return;
    const name = draft.name.trim();
    if (!name) return setError('Dê um nome ao objetivo.');
    if (draft.kind === 'emergency' && !(draft.months && draft.months > 0 && draft.months <= 120)) return setError('Indique quantos meses de despesas, entre 1 e 120.');
    if (draft.kind !== 'emergency' && !(draft.amount && draft.amount > 0)) return setError('Indique um valor maior que zero.');
    if (draft.kind === 'asset' && !draft.assetId) return setError('Escolha a conta ou o investimento.');
    const goal: Goal = {
      id: draft.id ?? newId('goal'),
      name,
      kind: draft.kind,
      ...(draft.kind === 'asset' ? { assetId: draft.assetId } : {}),
      ...(draft.kind === 'emergency' ? { months: draft.months } : { amount: draft.amount }),
      ...(draft.by ? { by: draft.by } : {}),
    };
    const editing = draft.id !== undefined;
    void update((current) => {
      const list = current.goals ?? [];
      return { ...current, goals: editing ? list.map((g) => (g.id === goal.id ? goal : g)) : [...list, goal] };
    }, editing ? 'Objetivo alterado.' : `Objetivo "${name}" criado.`).then((saved) => { if (saved) setDraft(null); });
  };

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Objetivos</h1>
          <p>O que falta para cada objetivo e quando a projeção lá chega. Os valores são nominais.</p>
        </div>
        {!draft && <Button variant="primary" icon={mdiPlus} onClick={() => open()}>Novo objetivo</Button>}
      </header>

      {draft && (
        <Card title={draft.id ? 'Alterar objetivo' : 'Novo objetivo'}>
          <form ref={reveal} onSubmit={(event) => { event.preventDefault(); submit(); }}>
            <div className="form-row">
              <Field label="Nome">
                <input type="text" aria-label="Nome" autoFocus maxLength={80} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
              </Field>
              <Field label="Tipo">
                <select value={draft.kind} onChange={(event) => setDraft({ ...draft, kind: event.target.value as Goal['kind'] })}>
                  {(Object.keys(KIND_NAMES) as Goal['kind'][]).map((kind) => <option key={kind} value={kind}>{KIND_NAMES[kind]}</option>)}
                </select>
              </Field>
              {draft.kind === 'asset' && (
                <Field label="Conta ou investimento">
                  <select value={draft.assetId} onChange={(event) => setDraft({ ...draft, assetId: event.target.value })}>
                    {data.assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
                  </select>
                </Field>
              )}
              {draft.kind === 'emergency'
                ? <Field label="Meses de despesas"><NumberInput label="Meses de despesas" width="narrow" suffix="meses" value={draft.months} onChange={(months) => setDraft({ ...draft, months })} /></Field>
                : <Field label="Valor a atingir"><NumberInput label="Valor a atingir" value={draft.amount} onChange={(amount) => setDraft({ ...draft, amount })} /></Field>}
              <Field label="Até (opcional)"><MonthInput label="Data do objetivo" optional value={draft.by} onChange={(by) => setDraft({ ...draft, by })} /></Field>
            </div>
            {draft.kind === 'emergency' && <p className="hint">Compara o saldo da conta com a média mensal das despesas dos últimos 12 meses fechados.</p>}
            {error && <p className="form-error">{error}</p>}
            <div className="toolbar" style={{ marginTop: 12 }}>
              <Button type="submit" variant="primary" disabled={saving}>Guardar objetivo</Button>
              <Button variant="quiet" onClick={() => setDraft(null)}>Cancelar</Button>
            </div>
          </form>
        </Card>
      )}

      <Card>
        {goals.length === 0 ? <Empty>Ainda não há objetivos. Um fundo de emergência, um valor num investimento ou um património financeiro a atingir.</Empty> : goals.map((goal) => {
          const baseStatus = goalStatus(data, goal, projection(baseScenarioId));
          const reached = baseStatus.progress !== null && baseStatus.progress >= 1;
          return (
          <div key={goal.id} className="goal">
            <GoalProgress data={data} goal={goal} status={baseStatus} />
            {!reached && others.map((scenario) => {
              const status = goalStatus(data, goal, projection(scenario.id));
              return (
                <span key={scenario.id} className="muted-text">
                  {scenario.name}: {status.reachedMonth ? monthLabel(status.reachedMonth) : 'não é atingido'}
                  {status.onTime !== null && <> <span className={`badge ${status.onTime ? 'good' : 'warn'}`}>{status.onTime ? 'A tempo' : 'Depois da data'}</span></>}
                </span>
              );
            })}
            <div className="toolbar">
              <Button variant="quiet" icon={mdiPencilOutline} onClick={() => open(goal)}>Alterar</Button>
              <ConfirmButton icon={mdiDeleteOutline} confirmLabel="Apagar o objetivo" disabled={saving}
                onConfirm={() => void update((current) => ({ ...current, goals: (current.goals ?? []).filter((g) => g.id !== goal.id) }), 'Objetivo apagado.')}>
                Apagar
              </ConfirmButton>
            </div>
          </div>
          );
        })}
      </Card>
    </>
  );
}
