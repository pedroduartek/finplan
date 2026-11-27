import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { project } from '../src/domain/engine';
import { parseData } from '../src/domain/schema';

/**
 * Optional check against the owner's private data: when the data folder holds a parity.json
 * (expected values per month, exported from the spreadsheet the app replaced), the engine must
 * reproduce every month to the cent. Skipped everywhere else; no private value lives in this repository.
 */
const dir = process.env.FINPLAN_DIR ?? join(homedir(), '.finplan');
// The data as it was migrated, kept apart once the live file moves away from the spreadsheet.
const snapshot = join(dir, 'parity-data.json');
const dataFile = existsSync(snapshot) ? snapshot : join(dir, 'finplan.json');
const parityFile = join(dir, 'parity.json');
const available = process.env.FINPLAN_PARITY !== 'off' && existsSync(dataFile) && existsSync(parityFile);

interface ParityMonth {
  month: string;
  cash: number;
  etfs: number;
  ppr: number;
  income: number;
  spending: number;
  remaining: number;
}

describe.skipIf(!available)('parity with the original spreadsheet', () => {
  it('reproduces every month to the cent', () => {
    const data = parseData(JSON.parse(readFileSync(dataFile, 'utf8')));
    const expected = JSON.parse(readFileSync(parityFile, 'utf8')) as ParityMonth[];
    const results = new Map(project(data, data.scenarios[0]!.id).map((r) => [r.month, r]));
    const differences: string[] = [];
    const check = (month: string, field: string, actual: number | undefined, wanted: number) => {
      if (actual === undefined || Math.abs(actual - wanted) > 0.005) differences.push(`${month} ${field}: ${actual} vs ${wanted}`);
    };
    for (const row of expected) {
      const result = results.get(row.month);
      check(row.month, 'cash', result?.balances.cash, row.cash);
      check(row.month, 'etfs', result?.balances.etfs, row.etfs);
      check(row.month, 'ppr', result?.balances.ppr, row.ppr);
      check(row.month, 'income', result?.income, row.income);
      check(row.month, 'spending', result && result.expenses + result.invested, row.spending);
      check(row.month, 'remaining', result?.remaining, row.remaining);
    }
    expect(differences.slice(0, 10)).toEqual([]);
    expect(expected.length).toBeGreaterThan(0);
  });
});
