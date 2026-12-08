import { useState } from 'react';
import { mdiContentSaveOutline } from '@mdi/js';
import { lastClosedMonth } from '../../domain/engine';
import { addItem, itemNames, monthLines } from '../../domain/items';
import { Button, Card, Empty, Field, NumberInput } from '../components/ui';
import { money, moneyExact, monthLabel } from '../format';
import { currentMonth, OTHER_ITEMS } from '../helpers';
import { useData } from '../store';

/** The name of a line added here without a description; "Outros" stays the plan's remainder. */
const NO_DESCRIPTION = 'Sem descrição';

/** A quick way to add a spending line to the current month, made for the phone. */
export function QuickAddScreen() {
  const { data, update, saving, projection, baseScenarioId } = useData();
  const month = currentMonth();
  const itemised = data.categories.filter((c) => c.itemised);
  const [categoryId, setCategoryId] = useState(() => (itemised.find((c) => c.id === 'extras') ?? itemised[0])?.id ?? '');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState<number | undefined>(undefined);
  // A new key clears the amount field even when it still has focus.
  const [round, setRound] = useState(0);

  const header = (
    <header className="page-header"><div><h1>Adicionar</h1><p>{monthLabel(month)}</p></div></header>
  );
  const last = lastClosedMonth(data);
  if (last !== undefined && month <= last) {
    return <>{header}<Card><Empty>{monthLabel(month)} já está fechado.</Empty></Card></>;
  }
  if (!itemised.some((c) => c.id === categoryId)) {
    return <>{header}<Card><Empty>Não há categorias com linhas. Marque uma no ecrã Dados.</Empty></Card></>;
  }

  const budget = projection(baseScenarioId).find((r) => r.month === month)?.budget[categoryId] ?? 0;
  const lines = monthLines(data, baseScenarioId, month, categoryId, budget, OTHER_ITEMS);
  const total = lines.reduce((sum, line) => sum + line.amount, 0);
  const listId = `quick-names-${categoryId}`;

  const save = async () => {
    if (amount === undefined || amount <= 0) return;
    const item = { name: name.trim() || NO_DESCRIPTION, amount };
    const saved = await update((current) => addItem(current, baseScenarioId, month, categoryId, item, OTHER_ITEMS, budget), 'Despesa adicionada');
    if (saved) {
      setName('');
      setAmount(undefined);
      setRound((value) => value + 1);
    }
  };

  return (
    <>
      {header}
      <Card>
        <form className="quick-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <Field label="Categoria">
            <select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
              {itemised.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Descrição">
            <input type="text" list={listId} value={name} placeholder={NO_DESCRIPTION} onChange={(event) => setName(event.target.value)} />
            <datalist id={listId}>{itemNames(data, categoryId).map((item) => <option key={item} value={item} />)}</datalist>
          </Field>
          <Field label="Valor" group>
            <NumberInput key={round} label="Valor" value={amount} onChange={setAmount} />
          </Field>
          <div>
            <Button type="submit" variant="primary" icon={mdiContentSaveOutline} disabled={saving || amount === undefined || amount <= 0}>Guardar</Button>
          </div>
        </form>
      </Card>
      <Card title={`${itemised.find((c) => c.id === categoryId)!.name} em ${monthLabel(month)}`}>
        {lines.length === 0 ? <Empty>Ainda sem despesas este mês.</Empty> : lines.map((line, index) => (
          <div key={`${index}-${line.name}`} className="summary-line"><span>{line.name}</span><span>{moneyExact(line.amount)}</span></div>
        ))}
        <div className="summary-line strong"><span>Total</span><span>{Math.abs(budget) < 0.005 ? money(total) : `${money(total)} de ${money(budget)} planeados`}</span></div>
      </Card>
    </>
  );
}
