/** A calendar month as "YYYY-MM". Lexicographic order equals chronological order. */
export type Month = string;

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export const isMonth = (value: string): boolean => MONTH_PATTERN.test(value);

export const monthIndex = (month: Month): number =>
  Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;

export const monthFromIndex = (index: number): Month =>
  `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;

export const addMonths = (month: Month, count: number): Month =>
  monthFromIndex(monthIndex(month) + count);

export const yearOf = (month: Month): number => Number(month.slice(0, 4));

/** 1 for January through 12 for December. */
export const monthOfYear = (month: Month): number => Number(month.slice(5, 7));

export const monthRange = (from: Month, to: Month): Month[] => {
  const months: Month[] = [];
  for (let index = monthIndex(from); index <= monthIndex(to); index++) {
    months.push(monthFromIndex(index));
  }
  return months;
};

export const monthOfDate = (date: Date): Month =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
