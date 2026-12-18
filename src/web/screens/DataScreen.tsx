import { mdiArchiveOutline, mdiCalendarArrowRight, mdiFormatListBulleted, mdiBackupRestore, mdiDeleteOutline, mdiDownload, mdiFolderSyncOutline, mdiPlus, mdiUpload } from '@mdi/js';
import { useEffect, useState } from 'react';
import { newId } from '../../domain/operations';
import type { Asset, Category, FinplanData } from '../../domain/schema';
import { useJsonFile } from '../App';
import { api, ApiError, type BackupInfo, type MirrorStatus } from '../api';
import { Button, Card, ConfirmButton, Empty, Field, reveal, MonthInput, NumberInput, TextInput } from '../components/ui';
import { dateTimeLabel, monthLabel } from '../format';
import { GROUP_LABELS, KIND_LABELS } from '../helpers';
import { useData } from '../store';

const categoryInUse = (data: FinplanData, id: string): boolean =>
  data.months.some((m) => id in m.amounts || (m.planned !== undefined && id in m.planned)) ||
  data.scenarios.some((s) => s.rules.some((r) => r.categoryId === id) || s.events.some((e) => e.categoryId === id || e.basedOnCategoryId === id));

const assetInUse = (data: FinplanData, id: string): boolean =>
  data.months.some((m) => m.balances && id in m.balances) ||
  data.categories.some((c) => c.assetId === id) ||
  (data.goals ?? []).some((g) => g.assetId === id) ||
  data.scenarios.some((s) => s.assetGrowth.some((g) => g.assetId === id));

export function DataScreen() {
  const { data, file, update, saving, replaceAll, adopt } = useData();
  const [backups, setBackups] = useState<BackupInfo[] | null>(null);
  const [pending, setPending] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);
  const [horizon, setHorizon] = useState(data.settings.horizon);
  const [inflation, setInflation] = useState(data.settings.inflation);
  const [byYear, setByYear] = useState<Record<string, number>>(data.settings.inflationByYear ?? {});
  const firstYear = new Date().getFullYear();
  const yearChoices = Array.from({ length: Math.max(1, Number(horizon.slice(0, 4)) - firstYear + 1) }, (_, index) => String(firstYear + index));
  const [ownYear, setOwnYear] = useState(String(firstYear + 1));
  const [ownRate, setOwnRate] = useState<number | undefined>(undefined);
  const ownYears = Object.keys(byYear).sort();
  const settingsChanged = horizon !== data.settings.horizon || inflation !== data.settings.inflation ||
    JSON.stringify(byYear, ownYears) !== JSON.stringify(data.settings.inflationByYear ?? {}, Object.keys(data.settings.inflationByYear ?? {}).sort());
  const picker = useJsonFile((raw) => { setError(null); setPending(raw); }, setError);

  useEffect(() => {
    let current = true;
    api.backups().then((list) => { if (current) setBackups(list); }).catch(() => { if (current) setBackups([]); });
    return () => { current = false; };
  }, [data.revision]);

  const download = () => {
    const url = URL.createObjectURL(new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `finplan-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };
  const restore = (name: string) => {
    api.restore(name)
      .then((response) => adopt(response.data, 'Cópia de segurança reposta.'))
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Não foi possível repor a cópia.'));
  };

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Dados</h1>
          <p>Tudo fica num único ficheiro neste computador. Para mudar de computador, exporte aqui e importe lá.</p>
        </div>
      </header>

      <Card title="Ficheiro de dados" actions={
        <>
          <Button icon={mdiDownload} onClick={download}>Exportar</Button>
          <Button icon={mdiUpload} onClick={picker.choose} disabled={saving}>Importar</Button>
        </>
      }>
        <p className="path">{file}</p>
        <p className="hint">Revisão {data.revision}, guardada em {dateTimeLabel(data.updatedAt)}.</p>
        {picker.element}
        {pending !== null && (
          <div className="form-box">
            <p>Importar substitui todos os dados atuais pelo ficheiro escolhido. Os dados atuais ficam nas cópias de segurança.</p>
            <div className="toolbar" style={{ marginTop: 10 }}>
              <Button variant="danger" disabled={saving} onClick={() => void replaceAll(pending, 'Dados importados.').then(() => setPending(null))}>Substituir todos os dados</Button>
              <Button variant="quiet" onClick={() => setPending(null)}>Cancelar</Button>
            </div>
          </div>
        )}
        {error && <p className="form-error">{error}</p>}
      </Card>

      <Card title="Projeção" hint="O último mês que a projeção calcula, e a inflação esperada. A inflação não altera nenhum valor: serve só para ver o futuro em euros de hoje.">
        <div className="form-row">
          <Field label="Último mês"><MonthInput label="Horizonte" value={horizon} onChange={setHorizon} /></Field>
          <Field label="Inflação por ano"><NumberInput label="Inflação por ano" width="narrow" scale={100} suffix="%" placeholder="Nenhuma" value={inflation} onChange={setInflation} /></Field>
          <Button variant="primary" disabled={saving || !horizon || !settingsChanged}
            onClick={() => void update((current) => ({
              ...current,
              settings: { horizon, ...(inflation !== undefined ? { inflation, ...(ownYears.length > 0 ? { inflationByYear: byYear } : {}) } : {}) },
            }), `Projeção até ${monthLabel(horizon)}${inflation !== undefined ? ', com inflação definida' : ''}.`)}>
            Guardar
          </Button>
        </div>
        {inflation !== undefined && (
          <>
            <p className="hint" style={{ marginTop: 12 }}>Anos com inflação própria, por exemplo uma previsão para o ano seguinte. Os restantes usam a inflação por ano.</p>
            {ownYears.map((year) => (
              <div key={year} className="toolbar" style={{ marginTop: 6 }}>
                <span>{year}: {(byYear[year]! * 100).toLocaleString('pt-PT', { maximumFractionDigits: 2 })} %</span>
                <Button variant="quiet" icon={mdiDeleteOutline} onClick={() => setByYear(Object.fromEntries(Object.entries(byYear).filter(([key]) => key !== year)))}>Remover</Button>
              </div>
            ))}
            <div className="form-row" style={{ marginTop: 8 }}>
              <Field label="Ano">
                <select aria-label="Ano com inflação própria" value={ownYear} onChange={(event) => setOwnYear(event.target.value)}>
                  {yearChoices.map((year) => <option key={year} value={year}>{year}</option>)}
                </select>
              </Field>
              <Field label="Inflação nesse ano"><NumberInput label="Inflação nesse ano" width="narrow" scale={100} suffix="%" value={ownRate} onChange={setOwnRate} /></Field>
              <Button icon={mdiPlus} disabled={ownRate === undefined}
                onClick={() => { setByYear({ ...byYear, [ownYear]: ownRate! }); setOwnRate(undefined); }}>
                Adicionar ano
              </Button>
            </div>
          </>
        )}
      </Card>

      <CategoriesCard />
      <AssetsCard />

      <MirrorCard revision={data.revision} />

      <Card title="Cópias de segurança" hint="Cada alteração guarda a versão anterior. Ficam as 20 mais recentes e uma por dia durante 90 dias.">
        {backups === null ? <Empty>A carregar.</Empty> : backups.length === 0 ? <Empty>Ainda não há cópias de segurança.</Empty> : (
          <div className="table-scroll" style={{ maxHeight: 340, overflowY: 'auto' }}>
            <table>
              <thead><tr><th>Guardada em</th><th className="num">Revisão</th><th className="num">Tamanho</th><th /></tr></thead>
              <tbody>
                {backups.map((backup) => (
                  <tr key={backup.name}>
                    <td>{dateTimeLabel(backup.savedAt)}</td>
                    <td className="num">{backup.revision}</td>
                    <td className="num">{Math.max(1, Math.round(backup.size / 1024))} kB</td>
                    <td className="actions">
                      <ConfirmButton icon={mdiBackupRestore} confirmLabel="Repor esta versão" onConfirm={() => restore(backup.name)} disabled={saving}>Repor</ConfirmButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function MirrorCard({ revision }: { revision: number }) {
  const [status, setStatus] = useState<MirrorStatus | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    api.mirror().then((next) => { if (current) setStatus(next); }).catch(() => { if (current) setStatus({ supported: true, dir: null, copiedAt: null, error: null }); });
    return () => { current = false; };
  }, [revision]);

  const apply = (dir: string | null) => {
    setBusy(true);
    setError(null);
    api.setMirror(dir)
      .then((next) => { setStatus(next); setDraft(null); })
      .catch((failure: unknown) => setError(
        failure instanceof ApiError && failure.code === 'invalid-mirror'
          ? 'Não foi possível usar essa pasta. Indique o caminho completo de uma pasta onde se possa escrever, fora da pasta dos dados.'
          : 'Não foi possível guardar a pasta.',
      ))
      .finally(() => setBusy(false));
  };

  if (status && !status.supported) return null;

  return (
    <Card title="Segunda cópia" hint="Uma pasta noutro disco ou numa pasta sincronizada. Cada alteração copia para lá o ficheiro atual e guarda uma cópia por mês. Esta escolha fica só neste computador."
      actions={status && draft === null && <Button icon={mdiFolderSyncOutline} onClick={() => { setError(null); setDraft(status.dir ?? ''); }}>{status.dir ? 'Mudar pasta' : 'Escolher pasta'}</Button>}>
      {status === null ? <Empty>A carregar.</Empty> : status.dir === null ? <Empty>Sem segunda cópia: os dados e as cópias de segurança estão todos na mesma pasta.</Empty> : (
        <>
          <p className="path">{status.dir}</p>
          <p className="hint">{status.copiedAt ? `Última cópia em ${dateTimeLabel(status.copiedAt)}.` : 'Ainda sem cópia: é feita na próxima alteração.'}</p>
          {status.error && <p className="form-error">A última cópia falhou. Os dados foram guardados na pasta principal.</p>}
        </>
      )}
      {draft !== null && (
        <form ref={reveal} className="form-box" onSubmit={(event) => { event.preventDefault(); apply(draft); }}>
          <div className="form-row">
            <Field label="Caminho completo da pasta">
              <input type="text" aria-label="Caminho completo da pasta" autoFocus style={{ width: 420, maxWidth: '100%' }} value={draft} onChange={(event) => setDraft(event.target.value)} />
            </Field>
            <Button type="submit" variant="primary" disabled={busy || !draft.trim()}>Guardar pasta</Button>
            {status?.dir && <Button variant="danger" disabled={busy} onClick={() => apply(null)}>Deixar de copiar</Button>}
            <Button variant="quiet" onClick={() => setDraft(null)}>Cancelar</Button>
          </div>
          {error && <p className="form-error">{error}</p>}
        </form>
      )}
    </Card>
  );
}

function CategoriesCard() {
  const { data, update, saving } = useData();
  const investments = data.assets.filter((a) => a.kind === 'investment');
  const [draft, setDraft] = useState<{ name: string; kind: Category['kind']; group: NonNullable<Category['group']>; assetId: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const change = (id: string, patch: (category: Category) => Category, message: string) =>
    void update((current) => ({ ...current, categories: current.categories.map((c) => (c.id === id ? patch({ ...c }) : c)) }), message);
  const add = () => {
    if (!draft) return;
    const name = draft.name.trim();
    if (!name) return setError('Indique o nome da categoria.');
    if (draft.kind === 'investment' && !draft.assetId) return setError('Crie primeiro um investimento na lista abaixo.');
    const category: Category = {
      id: newId('cat'),
      name,
      kind: draft.kind,
      ...(draft.kind === 'expense' ? { group: draft.group } : {}),
      ...(draft.kind === 'investment' ? { assetId: draft.assetId } : {}),
    };
    setError(null);
    void update((current) => ({ ...current, categories: [...current.categories, category] }), `Categoria "${name}" criada.`)
      .then((saved) => { if (saved) setDraft(null); });
  };

  return (
    <Card title="Categorias" hint="As linhas de rendimento, despesa e investimento de cada mês. Uma categoria arquivada deixa de aparecer nos meses novos."
      actions={<Button icon={mdiPlus} onClick={() => { setError(null); setDraft({ name: '', kind: 'expense', group: 'needs', assetId: investments[0]?.id ?? '' }); }}>Nova categoria</Button>}>
      {data.categories.length === 0 ? <Empty>Sem categorias.</Empty> : (
        <div className="table-scroll">
          <table>
            <thead><tr><th>Nome</th><th>Tipo</th><th>Grupo ou investimento</th><th /></tr></thead>
            <tbody>
              {data.categories.map((category) => (
                <tr key={category.id} className={category.archived ? 'muted' : ''}>
                  <td><TextInput label={`Nome de ${category.name}`} value={category.name} width={240} onCommit={(name) => change(category.id, (c) => ({ ...c, name }), 'Nome alterado.')} /></td>
                  <td>{KIND_LABELS[category.kind]} {category.archived && <span className="badge">Arquivada</span>} {category.paidMonthAfter && <span className="badge">Aumenta em fevereiro</span>}</td>
                  <td>
                    {category.kind === 'expense' && (
                      <select aria-label={`Grupo de ${category.name}`} value={category.group ?? ''} disabled={saving}
                        onChange={(event) => change(category.id, (c) => {
                          const { group: _group, ...rest } = c;
                          return event.target.value ? { ...rest, group: event.target.value as NonNullable<Category['group']> } : rest;
                        }, 'Grupo alterado.')}>
                        <option value="">Sem grupo</option>
                        {Object.entries(GROUP_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    )}
                    {category.kind === 'investment' && (
                      <select aria-label={`Investimento de ${category.name}`} value={category.assetId ?? ''} disabled={saving}
                        onChange={(event) => change(category.id, (c) => ({ ...c, assetId: event.target.value }), 'Investimento alterado.')}>
                        {investments.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
                      </select>
                    )}
                  </td>
                  <td className="actions">
                    {category.kind !== 'investment' && (
                      <Button variant="quiet" icon={mdiFormatListBulleted} disabled={saving} title="Com linhas, cada valor do mês é escrito com uma descrição e a categoria soma-os."
                        onClick={() => change(category.id, (c) => { const { itemised: _itemised, ...rest } = c; return c.itemised ? rest : { ...rest, itemised: true }; }, category.itemised ? 'A categoria volta a ter um só valor por mês.' : 'A categoria passa a ter linhas com descrição.')}>
                        {category.itemised ? 'Um só valor' : 'Detalhar por linhas'}
                      </Button>
                    )}
                    {category.kind === 'income' && (
                      <Button variant="quiet" icon={mdiCalendarArrowRight} disabled={saving} title="Para um ordenado: o valor de cada mês é o recibo do mês anterior, por isso o aumento anual entra em fevereiro."
                        onClick={() => change(category.id, (c) => { const { paidMonthAfter: _paid, ...rest } = c; return c.paidMonthAfter ? rest : { ...rest, paidMonthAfter: true }; }, category.paidMonthAfter ? 'O aumento anual volta a entrar em janeiro.' : 'O aumento anual passa a entrar em fevereiro.')}>
                        {category.paidMonthAfter ? 'Aumento em janeiro' : 'Aumento em fevereiro'}
                      </Button>
                    )}
                    <Button variant="quiet" icon={mdiArchiveOutline} disabled={saving}
                      onClick={() => change(category.id, (c) => { const { archived: _archived, ...rest } = c; return c.archived ? rest : { ...rest, archived: true }; }, category.archived ? 'Categoria reativada.' : 'Categoria arquivada.')}>
                      {category.archived ? 'Reativar' : 'Arquivar'}
                    </Button>
                    {!categoryInUse(data, category.id) && (
                      <ConfirmButton icon={mdiDeleteOutline} confirmLabel="Apagar categoria" disabled={saving}
                        onConfirm={() => void update((current) => ({ ...current, categories: current.categories.filter((c) => c.id !== category.id) }), 'Categoria apagada.')}>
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
        <form ref={reveal} className="form-box" onSubmit={(event) => { event.preventDefault(); add(); }}>
          <div className="form-row">
            <Field label="Nome"><input type="text" aria-label="Nome da categoria" maxLength={80} autoFocus value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></Field>
            <Field label="Tipo">
              <select value={draft.kind} onChange={(event) => setDraft({ ...draft, kind: event.target.value as Category['kind'] })}>
                {Object.entries(KIND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </Field>
            {draft.kind === 'expense' && (
              <Field label="Grupo">
                <select value={draft.group} onChange={(event) => setDraft({ ...draft, group: event.target.value as NonNullable<Category['group']> })}>
                  {Object.entries(GROUP_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </Field>
            )}
            {draft.kind === 'investment' && (
              <Field label="Investimento">
                <select value={draft.assetId} onChange={(event) => setDraft({ ...draft, assetId: event.target.value })}>
                  {investments.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
                </select>
              </Field>
            )}
            <Button type="submit" variant="primary" disabled={saving}>Criar categoria</Button>
            <Button variant="quiet" onClick={() => setDraft(null)}>Cancelar</Button>
          </div>
          {error && <p className="form-error">{error}</p>}
        </form>
      )}
    </Card>
  );
}

function AssetsCard() {
  const { data, update, saving } = useData();
  const [name, setName] = useState<string | null>(null);

  const add = () => {
    const clean = name?.trim();
    if (!clean) return;
    const asset: Asset = { id: newId('asset'), name: clean, kind: 'investment' };
    void update((current) => ({ ...current, assets: [...current.assets, asset] }), `Investimento "${clean}" criado.`)
      .then((saved) => { if (saved) setName(null); });
  };

  return (
    <Card title="Conta e investimentos" hint="Onde está o dinheiro. Há uma só conta; os investimentos recebem as entregas das categorias de investimento."
      actions={<Button icon={mdiPlus} onClick={() => setName('')}>Novo investimento</Button>}>
      <div className="table-scroll">
        <table>
          <thead><tr><th>Nome</th><th>Tipo</th><th /></tr></thead>
          <tbody>
            {data.assets.map((asset) => (
              <tr key={asset.id}>
                <td>
                  <TextInput label={`Nome de ${asset.name}`} value={asset.name} width={240}
                    onCommit={(next) => void update((current) => ({ ...current, assets: current.assets.map((a) => (a.id === asset.id ? { ...a, name: next } : a)) }), 'Nome alterado.')} />
                </td>
                <td>{asset.kind === 'cash' ? 'Conta' : 'Investimento'}</td>
                <td className="actions">
                  {asset.kind === 'investment' && !assetInUse(data, asset.id) && (
                    <ConfirmButton icon={mdiDeleteOutline} confirmLabel="Apagar investimento" disabled={saving}
                      onConfirm={() => void update((current) => ({ ...current, assets: current.assets.filter((a) => a.id !== asset.id) }), 'Investimento apagado.')}>
                      Apagar
                    </ConfirmButton>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {name !== null && (
        <form ref={reveal} className="form-box form-row" onSubmit={(event) => { event.preventDefault(); add(); }}>
          <Field label="Nome"><input type="text" aria-label="Nome do investimento" maxLength={80} autoFocus value={name} onChange={(event) => setName(event.target.value)} /></Field>
          <Button type="submit" variant="primary" disabled={saving || !name.trim()}>Criar investimento</Button>
          <Button variant="quiet" onClick={() => setName(null)}>Cancelar</Button>
        </form>
      )}
    </Card>
  );
}
