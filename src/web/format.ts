import { monthOfYear, yearOf, type Month } from '../domain/month';

const whole = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, useGrouping: 'always' });
const cents = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });
const compact = new Intl.NumberFormat('pt-PT', { notation: 'compact', maximumSignificantDigits: 3 });

export const MONTH_NAMES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

/** Negative zero and tiny float leftovers show as zero. */
const tidy = (value: number): number => (Math.abs(value) < 0.005 ? 0 : value);

export const money = (value: number): string => whole.format(tidy(Math.round(value)));
export const moneyExact = (value: number): string => cents.format(tidy(value));
export const moneyCompact = (value: number): string => `${compact.format(value)} €`;
export const signedMoney = (value: number): string => (Math.round(value) > 0 ? '+' : '') + money(value);

export const percent = (value: number | null, digits = 1): string =>
  value === null
    ? 'Sem dados'
    : new Intl.NumberFormat('pt-PT', { style: 'percent', minimumFractionDigits: 0, maximumFractionDigits: digits }).format(value);

export const monthLabel = (month: Month): string => `${MONTH_NAMES[monthOfYear(month) - 1]} de ${yearOf(month)}`;
export const monthShort = (month: Month): string => `${MONTH_NAMES[monthOfYear(month) - 1]!.slice(0, 3)} ${yearOf(month)}`;

export const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

/** Reads a number typed the Portuguese way ("1 234,56") or with a decimal point. Null when it is not a number. */
export function parseNumber(text: string): number | null {
  let clean = text.replace(/[\s €%]/g, '');
  if (clean.includes(',')) clean = clean.replace(/\./g, '').replace(',', '.');
  else if ((clean.match(/\./g) ?? []).length > 1) clean = clean.replace(/\./g, '');
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(clean)) return null;
  return Number(clean);
}

/** A number as the user would type it: comma for decimals, no thousands separator. */
export const numberText = (value: number | undefined, decimals = 2): string =>
  value === undefined ? '' : String(Number(value.toFixed(decimals))).replace('.', ',');

/** "30k" becomes "30000" and "1,5k" becomes "1500"; any other text comes back as it is. */
export function expandThousands(text: string): string {
  const match = /^(.*\d)\s*k$/i.exec(text.trim());
  const amount = match ? parseNumber(match[1]!) : null;
  return amount === null ? text : numberText(amount * 1000);
}

export const dateTimeLabel = (iso: string): string =>
  new Date(iso).toLocaleString('pt-PT', { dateStyle: 'medium', timeStyle: 'short' });
