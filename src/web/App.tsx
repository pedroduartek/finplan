import { mdiBullseyeArrow, mdiChartBoxOutline, mdiCalendarMonthOutline, mdiCalendarTextOutline, mdiChartLine, mdiClose, mdiDatabaseOutline, mdiFinance, mdiHomeCityOutline, mdiPlusCircleOutline, mdiReload, mdiTable, mdiTuneVariant, mdiUnfoldLessHorizontal, mdiUnfoldMoreHorizontal, mdiViewDashboardOutline } from '@mdi/js';
import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { monthsWaiting } from '../domain/analysis';
import { exampleData } from '../domain/example';
import { addMonths, isMonth } from '../domain/month';
import { emptyData } from '../domain/schema';
import { Button, Icon } from './components/ui';
import { currentMonth, useRemembered } from './helpers';
import { AnalysisScreen } from './screens/AnalysisScreen';
import { Assumptions } from './screens/Assumptions';
import { Dashboard } from './screens/Dashboard';
import { DataScreen } from './screens/DataScreen';
import { GoalsScreen } from './screens/GoalsScreen';
import { LoanScreen } from './screens/LoanScreen';
import { YearScreen } from './screens/YearScreen';
import { MonthScreen } from './screens/MonthScreen';
import { Projection } from './screens/Projection';
import { QuickAddScreen } from './screens/QuickAddScreen';
import { SheetScreen } from './screens/SheetScreen';
import { useStore, type Notice } from './store';

// `phone`: shown on a phone before "Versão completa"; `phoneLabel`: its name there.
const SECTIONS: { path: string; label: string; icon: string; phone?: boolean; phoneLabel?: string }[] = [
  { path: 'painel', label: 'Painel', icon: mdiViewDashboardOutline, phone: true, phoneLabel: 'Resumo' },
  { path: 'adicionar', label: 'Adicionar', icon: mdiPlusCircleOutline, phone: true },
  { path: 'mes', label: 'Mês', icon: mdiCalendarMonthOutline },
  { path: 'ano', label: 'Ano', icon: mdiCalendarTextOutline },
  { path: 'projecao', label: 'Projeção', icon: mdiChartLine },
  { path: 'analise', label: 'Análise', icon: mdiChartBoxOutline },
  { path: 'folha', label: 'Folha', icon: mdiTable },
  { path: 'credito', label: 'Crédito', icon: mdiHomeCityOutline },
  { path: 'objetivos', label: 'Objetivos', icon: mdiBullseyeArrow },
  { path: 'pressupostos', label: 'Pressupostos', icon: mdiTuneVariant },
  { path: 'dados', label: 'Dados', icon: mdiDatabaseOutline },
];

function useHashRoute(): string[] {
  const read = () => window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const [parts, setParts] = useState(read);
  useEffect(() => {
    const onChange = () => setParts(read());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return parts;
}

export function NoticeBar({ notice, onClose }: { notice: Notice; onClose?: () => void }) {
  return (
    <div className={`notice ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
      <div>
        <strong>{notice.text}</strong>
        {notice.details && notice.details.length > 0 && (
          <ul>{notice.details.slice(0, 8).map((detail) => <li key={detail}>{detail}</li>)}</ul>
        )}
      </div>
      {notice.reload && <Button icon={mdiReload} onClick={() => window.location.reload()}>Recarregar</Button>}
      {onClose && !notice.reload && <Button variant="quiet" icon={mdiClose} onClick={onClose}>Fechar</Button>}
    </div>
  );
}

/** Reads a JSON file chosen by the user and hands its content over. */
export function useJsonFile(onRead: (raw: unknown) => void, onError: (message: string) => void) {
  const input = useRef<HTMLInputElement>(null);
  const element = (
    <input
      ref={input}
      type="file"
      accept="application/json,.json"
      hidden
      onChange={async (event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        try {
          onRead(JSON.parse(await file.text()));
        } catch {
          onError('O ficheiro escolhido não é um ficheiro JSON válido.');
        }
      }}
    />
  );
  return { element, choose: () => input.current?.click() };
}

function Welcome() {
  const store = useStore();
  const [error, setError] = useState<string | null>(null);
  const file = useJsonFile(
    (raw) => { setError(null); void store.replaceAll(raw, 'Dados importados.'); },
    setError,
  );
  return (
    <div className="welcome">
      <section className="card">
        <h1>Finplan</h1>
        <p className="muted-text">Ainda não existem dados neste computador. Os dados ficam guardados em:</p>
        <p className="path">{store.file}</p>
        {store.notice && <div style={{ marginTop: 16 }}><NoticeBar notice={store.notice} onClose={store.dismissNotice} /></div>}
        {error && <p className="form-error">{error}</p>}
        <div className="options">
          <div className="option">
            <div><strong>Importar um ficheiro de dados</strong><p className="hint">Um finplan.json exportado noutro computador.</p></div>
            <Button variant="primary" onClick={file.choose} disabled={store.saving}>Escolher ficheiro</Button>
          </div>
          <div className="option">
            <div><strong>Experimentar com dados de exemplo</strong><p className="hint">Uma família fictícia, para ver como funciona.</p></div>
            <Button onClick={() => void store.replaceAll(exampleData(), 'Dados de exemplo carregados.')} disabled={store.saving}>Usar exemplo</Button>
          </div>
          <div className="option">
            <div><strong>Começar do zero</strong><p className="hint">Sem categorias nem meses; cria tudo no ecrã Dados.</p></div>
            <Button onClick={() => void store.replaceAll(emptyData(addMonths(currentMonth(), 180)), 'Ficheiro de dados criado.')} disabled={store.saving}>Começar vazio</Button>
          </div>
        </div>
        {file.element}
      </section>
    </div>
  );
}

/** Keeps the navigation usable when a screen fails to render. */
class ScreenBoundary extends Component<{ children: ReactNode }, { message: string | null }> {
  override state = { message: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    return { message: error instanceof Error ? error.message : String(error) };
  }
  override render() {
    if (this.state.message === null) return this.props.children;
    return <NoticeBar notice={{ kind: 'error', text: 'Este ecrã encontrou um erro. Os dados não foram alterados.', details: [this.state.message] }} />;
  }
}

export function App() {
  const store = useStore();
  const [section = 'painel', parameter] = useHashRoute();
  const [fullNav, setFullNav] = useRemembered('finplan.fullNav', ['true', 'false'] as const, 'false');
  // Braces matter: scrollTo can return a promise, which React would take for a cleanup function.
  useEffect(() => { window.scrollTo(0, 0); }, [section, parameter]);

  if (store.status === 'loading') return <div className="welcome"><p className="muted-text">A carregar os dados.</p></div>;
  if (store.status === 'failed') {
    return (
      <div className="welcome">
        <section className="card">
          <h1>Não foi possível abrir os dados</h1>
          {store.failure && <NoticeBar notice={store.failure} />}
          <p className="hint">O ficheiro não foi alterado. Corrija o problema ou importe outro ficheiro.</p>
          <div className="toolbar" style={{ marginTop: 16 }}>
            <Button variant="primary" onClick={() => void store.reload()}>Tentar de novo</Button>
          </div>
        </section>
        <WelcomeImportOnly />
      </div>
    );
  }
  if (store.status === 'empty' || !store.data) return <Welcome />;

  const active = SECTIONS.some((s) => s.path === section) ? section : 'painel';
  const waiting = monthsWaiting(store.data, currentMonth()).length;
  return (
    <div className="layout">
      <nav className={`sidebar ${fullNav === 'true' ? 'full' : ''}`} aria-label="Secções">
        <div className="brand"><Icon path={mdiFinance} size={24} />Finplan</div>
        {SECTIONS.map((item) => (
          <a key={item.path} href={`#/${item.path}`} className={`nav-link ${item.phone ? 'phone' : ''} ${active === item.path ? 'active' : ''}`}>
            <Icon path={item.icon} />
            {item.phoneLabel ? <><span className="wide-label">{item.label}</span><span className="phone-label">{item.phoneLabel}</span></> : item.label}
            {item.path === 'mes' && waiting > 0 && <span className="nav-count" title="Meses por fechar">{waiting}</span>}
          </a>
        ))}
        <div className="nav-toggle">
          <Button variant="quiet" icon={fullNav === 'true' ? mdiUnfoldLessHorizontal : mdiUnfoldMoreHorizontal} onClick={() => setFullNav(fullNav === 'true' ? 'false' : 'true')}>
            {fullNav === 'true' ? 'Versão simples' : 'Versão completa'}
          </Button>
        </div>
        <div className="sidebar-foot">{store.saving ? 'A guardar.' : `Revisão ${store.data.revision}`}</div>
      </nav>
      <main className="content">
        {store.notice && <NoticeBar notice={store.notice} onClose={store.dismissNotice} />}
        <ScreenBoundary key={`${active}/${parameter ?? ''}`}>
        {active === 'painel' && <Dashboard />}
        {active === 'adicionar' && <QuickAddScreen />}
        {active === 'mes' && <MonthScreen key={parameter ?? 'default'} month={parameter && isMonth(parameter) ? parameter : undefined} />}
        {active === 'ano' && <YearScreen year={parameter && /^\d{4}$/.test(parameter) ? Number(parameter) : undefined} />}
        {active === 'projecao' && <Projection />}
        {active === 'analise' && <AnalysisScreen />}
        {active === 'folha' && <SheetScreen />}
        {active === 'credito' && <LoanScreen />}
        {active === 'objetivos' && <GoalsScreen />}
        {active === 'pressupostos' && <Assumptions />}
        {active === 'dados' && <DataScreen />}
        </ScreenBoundary>
      </main>
    </div>
  );
}

/** When the data file is damaged, importing another one is the way out. */
function WelcomeImportOnly() {
  const store = useStore();
  const [error, setError] = useState<string | null>(null);
  const file = useJsonFile(
    (raw) => { setError(null); void store.replaceAll(raw, 'Dados importados.'); },
    setError,
  );
  return (
    <section className="card">
      <div className="option">
        <div><strong>Importar outro ficheiro de dados</strong><p className="hint">O ficheiro atual fica guardado nas cópias de segurança.</p></div>
        <Button onClick={file.choose} disabled={store.saving}>Escolher ficheiro</Button>
      </div>
      {store.notice && <NoticeBar notice={store.notice} onClose={store.dismissNotice} />}
      {error && <p className="form-error">{error}</p>}
      {file.element}
    </section>
  );
}
