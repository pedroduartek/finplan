import { monthIndex, yearOf, type Month } from './month';
import type { FinplanData } from './schema';

/** The inflation set for the year of a month: its own value, or the general one. */
export const inflationOf = (data: FinplanData, month: Month): number =>
  data.settings.inflationByYear?.[String(yearOf(month))] ?? data.settings.inflation ?? 0;

/** How much prices rise from one month to a later one. Each month takes a twelfth of the inflation of its year. */
export function priceFactor(data: FinplanData, from: Month, to: Month): number {
  const general = data.settings.inflation ?? 0;
  const byYear = data.settings.inflationByYear ?? {};
  let exponent = 0;
  for (let index = monthIndex(from) + 1; index <= monthIndex(to); index++) {
    exponent += Math.log1p(byYear[String(Math.floor(index / 12))] ?? general);
  }
  return Math.exp(exponent / 12);
}
