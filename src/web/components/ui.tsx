import { useState, type ReactNode } from 'react';
import { numberText, parseNumber, round2 } from '../format';

export function Icon({ path, size = 20 }: { path: string; size?: number }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={path} fill="currentColor" />
    </svg>
  );
}

interface ButtonProps {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'quiet';
  icon?: string;
  disabled?: boolean;
  type?: 'button' | 'submit';
  title?: string;
}

export function Button({ children, onClick, variant = 'secondary', icon, disabled, type = 'button', title }: ButtonProps) {
  return (
    <button type={type} className={`button ${variant}`} onClick={onClick} disabled={disabled} title={title}>
      {icon && <Icon path={icon} size={18} />}
      <span>{children}</span>
    </button>
  );
}

/** Asks for a second click before doing something that cannot be undone from the screen. */
export function ConfirmButton({ children, confirmLabel, onConfirm, icon, variant = 'danger', disabled }: {
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  icon?: string;
  variant?: ButtonProps['variant'];
  disabled?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return <Button variant="quiet" icon={icon} disabled={disabled} onClick={() => setAsking(true)}>{children}</Button>;
  }
  return (
    <span className="confirm">
      <Button variant={variant} onClick={() => { setAsking(false); onConfirm(); }}>{confirmLabel}</Button>
      <Button variant="quiet" onClick={() => setAsking(false)}>Cancelar</Button>
    </span>
  );
}

interface NumberInputProps {
  value: number | undefined;
  onChange: (value: number | undefined) => void;
  /** 100 to edit a fraction as a percentage. */
  scale?: number;
  suffix?: string;
  placeholder?: string;
  label: string;
  width?: 'narrow' | 'normal';
}

/** A number field that accepts a comma or a point for decimals and shows the stored value when not being edited. */
export function NumberInput({ value, onChange, scale = 1, suffix = '€', placeholder, label, width = 'normal' }: NumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = value === undefined ? undefined : value * scale;
  const text = draft ?? numberText(shown, scale === 1 ? 2 : 4);
  const invalid = draft !== null && draft.trim() !== '' && parseNumber(draft) === null;
  return (
    <span className={`number-input ${width} ${invalid ? 'invalid' : ''}`}>
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        value={text}
        placeholder={placeholder}
        onFocus={(event) => { setDraft(text); event.target.select(); }}
        onBlur={() => setDraft(null)}
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          if (next.trim() === '') return onChange(undefined);
          const parsed = parseNumber(next);
          if (parsed !== null) onChange(scale === 1 ? round2(parsed) : Number((parsed / scale).toFixed(6)));
        }}
      />
      <span className="suffix">{suffix}</span>
    </span>
  );
}

/** A text field that commits on blur or Enter, and ignores an empty value. */
export function TextInput({ value, onCommit, label, width }: { value: string; onCommit: (value: string) => void; label: string; width?: number }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const next = draft?.trim();
    setDraft(null);
    if (next && next !== value) onCommit(next);
  };
  return (
    <input
      type="text"
      aria-label={label}
      value={draft ?? value}
      maxLength={80}
      style={width ? { width } : undefined}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
    />
  );
}

export function MonthInput({ value, onChange, label, min, max }: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  min?: string;
  max?: string;
}) {
  return (
    <input
      type="month"
      className="month-input"
      aria-label={label}
      value={value}
      min={min}
      max={max}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

export function Card({ title, children, actions, hint }: { title?: string; children: ReactNode; actions?: ReactNode; hint?: string }) {
  return (
    <section className="card">
      {(title || actions) && (
        <header className="card-header">
          <div>
            {title && <h2>{title}</h2>}
            {hint && <p className="hint">{hint}</p>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, detail, tone }: { label: string; value: string; detail?: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className={`stat-value ${tone ?? ''}`}>{value}</span>
      {detail && <span className="stat-detail">{detail}</span>}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

/** Ref callback: brings a form that opened below the fold into view. */
export const reveal = (element: HTMLElement | null) => {
  element?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
};
