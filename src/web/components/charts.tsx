import { monthOfYear, yearOf, type Month } from '../../domain/month';
import { money, moneyCompact, monthLabel } from '../format';

interface TooltipProps {
  active?: boolean;
  label?: unknown;
  payload?: ReadonlyArray<{ name?: unknown; value?: unknown; color?: string }>;
}

/** Tooltip for charts whose x axis is a month and whose values are money. */
export function monthTooltip(showTotal: boolean) {
  return function MonthTooltip(raw: unknown) {
    const { active, label, payload } = raw as TooltipProps;
    if (!active || !payload?.length || typeof label !== 'string') return null;
    const total = payload.reduce((sum, entry) => sum + (typeof entry.value === 'number' ? entry.value : 0), 0);
    return (
      <div className="chart-tooltip">
        <strong>{monthLabel(label)}</strong>
        {payload.map((entry) => (
          <div key={String(entry.name)}>
            <span><span className="dot" style={{ background: entry.color }} /> {String(entry.name)}</span>
            <span>{typeof entry.value === 'number' ? money(entry.value) : ''}</span>
          </div>
        ))}
        {showTotal && payload.length > 1 && <div><span>Total</span><strong>{money(total)}</strong></div>}
      </div>
    );
  };
}

/** One tick per January, thinned out so that long horizons stay readable. */
export function yearTicks(months: Month[]): Month[] {
  const januaries = months.filter((m) => monthOfYear(m) === 1);
  const step = Math.max(1, Math.ceil(januaries.length / 10));
  return januaries.filter((_, index) => index % step === 0);
}

export const yearTick = (month: Month): string => String(yearOf(month));
export const moneyTick = (value: number): string => moneyCompact(value);
