import { monthOfYear, yearOf, type Month } from '../../domain/month';
import { money, moneyCompact, monthLabel, MONTH_NAMES } from '../format';

interface TooltipProps {
  active?: boolean;
  label?: unknown;
  payload?: ReadonlyArray<{ name?: unknown; value?: unknown; color?: string }>;
}

/** A single amount, or the two ends of a range. */
const moneyText = (value: unknown): string => {
  if (typeof value === 'number') return money(value);
  if (Array.isArray(value) && typeof value[0] === 'number' && typeof value[1] === 'number') return `${money(value[0])} a ${money(value[1])}`;
  return '';
};

/** Tooltip for charts whose x axis is a month. Values are money unless another format is given. */
export function monthTooltip(showTotal: boolean, valueText: (value: unknown) => string = moneyText, labelText: (month: Month) => string = monthLabel) {
  return function MonthTooltip(raw: unknown) {
    const { active, label, payload } = raw as TooltipProps;
    if (!active || !payload?.length || typeof label !== 'string') return null;
    const total = payload.reduce((sum, entry) => sum + (typeof entry.value === 'number' ? entry.value : 0), 0);
    return (
      <div className="chart-tooltip">
        <strong>{labelText(label)}</strong>
        {payload.map((entry) => (
          <div key={String(entry.name)}>
            <span><span className="dot" style={{ background: entry.color }} /> {String(entry.name)}</span>
            <span>{valueText(entry.value)}</span>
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

/** "Nov 26": short enough for one tick per month. */
export const monthTick = (month: Month): string => `${MONTH_NAMES[monthOfYear(month) - 1]!.slice(0, 3)} ${String(yearOf(month)).slice(2)}`;
export const yearTick =(month: Month): string => String(yearOf(month));
export const moneyTick = (value: number): string => moneyCompact(value);
