import { z } from 'zod';
import { isMonth, monthIndex } from './month';

/**
 * The data file holds only what the household decides or observes.
 * Everything else (totals, balances of future months, yearly summaries) is derived by the engine.
 * Amounts are in currency units (euros), not cents: growth rules produce fractions of a cent
 * that must survive from one year to the next.
 */
export const CURRENT_SCHEMA_VERSION = 1;

const id = z.string().min(1).max(64);
const month = z.string().refine(isMonth, 'Expected a month as YYYY-MM');
const money = z.number().finite();
const rate = z.number().finite().min(-1).max(10);

export const categorySchema = z.object({
  id,
  name: z.string().min(1).max(80),
  kind: z.enum(['income', 'expense', 'investment']),
  /** Only for expenses: how the household classifies the spending. */
  group: z.enum(['needs', 'wants', 'extras']).optional(),
  /** Only for investments: the asset that receives the contribution. */
  assetId: id.optional(),
  archived: z.boolean().optional(),
  /** The amount of a month is entered as named lines (one-off income or spending) instead of one figure. */
  itemised: z.boolean().optional(),
  /** Each month's amount is the previous month's pay, so the yearly growth lands in February. */
  paidMonthAfter: z.boolean().optional(),
});

export const assetSchema = z.object({
  id,
  name: z.string().min(1).max(80),
  kind: z.enum(['cash', 'investment']),
});

/** One named line of a category in a month. */
export const monthItemSchema = z.object({
  name: z.string().min(1).max(80),
  amount: money,
});

export const monthRecordSchema = z.object({
  month,
  /** Closed: what really happened. Open: a manual forecast that overrides the rules for that month. */
  closed: z.boolean(),
  amounts: z.record(id, money),
  /** The named lines behind the amount of a category: they add up to it. */
  items: z.record(id, z.array(monthItemSchema).min(1)).optional(),
  balances: z.record(id, money).optional(),
  /** Closed months: what the plan gave for the month when it was closed, kept to compare with what happened. */
  planned: z.record(id, money).optional(),
  /** Closed months: what was still owed on each loan at the end of the month, when it was checked. */
  debts: z.record(id, money).optional(),
  note: z.string().max(2000).optional(),
});

/** Sets the monthly budget of a category from a month on, and how it grows every January. */
export const ruleSchema = z.object({
  id,
  categoryId: id,
  from: month,
  monthlyAmount: money.optional(),
  annualGrowth: rate.optional(),
  /** true: grows by the inflation of each year, plus `annualGrowth` if given. false: back to a fixed rate. */
  growsWithInflation: z.boolean().optional(),
});

/** An amount that lands in specific months: once, or in the same months every year. */
export const eventSchema = z.object({
  id,
  name: z.string().min(1).max(80),
  categoryId: id,
  amount: money,
  /** Adds that category's monthly budget on top of the amount (for example a 13th salary). */
  basedOnCategoryId: id.optional(),
  recurrence: z.enum(['once', 'yearly']),
  from: month,
  until: month.optional(),
  monthsOfYear: z.array(z.number().int().min(1).max(12)).optional(),
});

export const assetGrowthSchema = z.object({
  id,
  assetId: id,
  from: month,
  annualRate: rate,
  /** yearly: applied to the balance every December. monthly: the same annual rate, compounded monthly. */
  compounding: z.enum(['yearly', 'monthly']),
});

/** A yearly interest rate of a loan from a month on. */
export const loanRateSchema = z.object({
  from: month,
  annualRate: rate,
  /** Share of any capital repaid ahead of schedule that the bank charges while this rate applies. */
  earlyRepaymentFee: rate.optional(),
});

/** A loan repaid in constant instalments, recalculated whenever the rate changes. */
export const loanSchema = z.object({
  id,
  name: z.string().min(1).max(80),
  /** The month the plan starts from, and what was owed at its end. */
  from: month,
  amount: money.positive(),
  /** The month of the last instalment. */
  end: month,
  rates: z.array(loanRateSchema).min(1),
  /** The expense category that pays the instalment: the plan adds the instalment to its budget. */
  categoryId: id.optional(),
  /** What the home that secures the loan is worth, to show net worth with the home and the debt. */
  propertyValue: money.optional(),
  /** Later valuations of the home: each one applies from its month on and leaves earlier months alone. */
  propertyValues: z.array(z.object({
    from: month,
    value: money,
    /** From this month on, the value also gains the interest the loan costs as contracted, without early repayments. */
    addsInterest: z.boolean().optional(),
    /** From this month on, the value rises with inflation. */
    growsWithInflation: z.boolean().optional(),
  })).optional(),
});

/** Capital repaid ahead of schedule: once, or every month. */
export const repaymentSchema = z.object({
  id,
  loanId: id,
  amount: money.positive(),
  recurrence: z.enum(['once', 'monthly']),
  from: month,
  until: month.optional(),
  /** payment: same end, lower instalment. term: same instalment, earlier end. */
  effect: z.enum(['payment', 'term']),
});

/** Once a year, the cash above an amount repays a loan ahead of schedule. */
export const sweepSchema = z.object({
  id,
  loanId: id,
  monthOfYear: z.number().int().min(1).max(12),
  /** What stays in the cash account. */
  keep: money.min(0),
  /** The month whose money `keep` is in: it rises with inflation from then on. Without it the amount is fixed. */
  keepInMoneyOf: month.optional(),
  from: month,
  until: month.optional(),
  effect: z.enum(['payment', 'term']),
});

export const scenarioSchema = z.object({
  id,
  name: z.string().min(1).max(80),
  /** A scenario with a parent holds only what differs from it. */
  parentId: id.optional(),
  rules: z.array(ruleSchema),
  events: z.array(eventSchema),
  assetGrowth: z.array(assetGrowthSchema),
  disabledEventIds: z.array(id).optional(),
  repayments: z.array(repaymentSchema).optional(),
  sweeps: z.array(sweepSchema).optional(),
});

/** Something to reach: an amount of net worth or of one asset, or a cash cushion of some months of spending. */
export const goalSchema = z.object({
  id,
  name: z.string().min(1).max(80),
  kind: z.enum(['netWorth', 'asset', 'emergency']),
  /** Only for asset goals. */
  assetId: id.optional(),
  /** Net worth and asset goals: the amount to reach. */
  amount: money.positive().optional(),
  /** Emergency goals: how many months of average spending the cash account should cover. */
  months: z.number().positive().max(120).optional(),
  by: month.optional(),
});

const baseDataSchema = z.object({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  /** Incremented on every save; the server rejects a save based on an older revision. */
  revision: z.number().int().min(0),
  updatedAt: z.string(),
  settings: z.object({
    horizon: month,
    /** Expected yearly inflation, used only to show future amounts in today's money. */
    inflation: rate.optional(),
    /** Years with their own inflation (a forecast, for instance), keyed by "YYYY"; the others use `inflation`. */
    inflationByYear: z.record(z.string().regex(/^\d{4}$/), rate).optional(),
  }),
  categories: z.array(categorySchema),
  assets: z.array(assetSchema),
  months: z.array(monthRecordSchema),
  scenarios: z.array(scenarioSchema).min(1),
  goals: z.array(goalSchema).optional(),
  loans: z.array(loanSchema).optional(),
});

export type Category = z.infer<typeof categorySchema>;
export type Asset = z.infer<typeof assetSchema>;
export type MonthRecord = z.infer<typeof monthRecordSchema>;
export type MonthItem = z.infer<typeof monthItemSchema>;
export type Rule = z.infer<typeof ruleSchema>;
export type PlannedEvent = z.infer<typeof eventSchema>;
export type AssetGrowth = z.infer<typeof assetGrowthSchema>;
export type Scenario = z.infer<typeof scenarioSchema>;
export type Goal = z.infer<typeof goalSchema>;
export type Loan = z.infer<typeof loanSchema>;
export type LoanRate = z.infer<typeof loanRateSchema>;
export type Repayment = z.infer<typeof repaymentSchema>;
export type Sweep = z.infer<typeof sweepSchema>;
export type FinplanData = z.infer<typeof baseDataSchema>;

type Issue = { path: (string | number)[]; message: string };

const duplicates = (values: string[]): string[] => {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return [...repeated];
};

/** Cross-reference checks that a shape schema cannot express. */
export function integrityIssues(data: FinplanData): Issue[] {
  const issues: Issue[] = [];
  const add = (path: (string | number)[], message: string) => issues.push({ path, message });

  for (const repeated of duplicates(data.categories.map((c) => c.id))) add(['categories'], `Duplicate category id "${repeated}"`);
  for (const repeated of duplicates(data.assets.map((a) => a.id))) add(['assets'], `Duplicate asset id "${repeated}"`);
  for (const repeated of duplicates(data.scenarios.map((s) => s.id))) add(['scenarios'], `Duplicate scenario id "${repeated}"`);
  for (const repeated of duplicates(data.months.map((m) => m.month))) add(['months'], `Duplicate month "${repeated}"`);

  const categories = new Map(data.categories.map((c) => [c.id, c]));
  const assets = new Map(data.assets.map((a) => [a.id, a]));
  const cashAssets = data.assets.filter((a) => a.kind === 'cash');
  if (cashAssets.length !== 1) add(['assets'], 'Exactly one cash asset is required');

  data.categories.forEach((category, index) => {
    if (category.kind === 'investment') {
      const asset = category.assetId ? assets.get(category.assetId) : undefined;
      if (!asset || asset.kind !== 'investment') add(['categories', index, 'assetId'], 'An investment category needs an investment asset');
    } else if (category.assetId) {
      add(['categories', index, 'assetId'], 'Only investment categories have an asset');
    }
    if (category.group && category.kind !== 'expense') add(['categories', index, 'group'], 'Only expense categories have a group');
  });

  const loans = new Map((data.loans ?? []).map((loan) => [loan.id, loan]));
  for (const repeated of duplicates((data.loans ?? []).map((loan) => loan.id))) add(['loans'], `Duplicate loan id "${repeated}"`);
  (data.loans ?? []).forEach((loan, index) => {
    if (loan.end <= loan.from) add(['loans', index, 'end'], 'The loan must end after it starts');
    if (loan.categoryId && categories.get(loan.categoryId)?.kind !== 'expense') add(['loans', index, 'categoryId'], 'The instalment is paid from an expense category');
    for (const repeated of duplicates(loan.rates.map((r) => r.from))) add(['loans', index, 'rates'], `More than one rate from ${repeated}`);
    for (const repeated of duplicates((loan.propertyValues ?? []).map((v) => v.from))) add(['loans', index, 'propertyValues'], `More than one home value from ${repeated}`);
  });

  const cashId = cashAssets[0]?.id;
  data.months.forEach((record, index) => {
    for (const loanId of Object.keys(record.debts ?? {})) {
      if (!loans.has(loanId)) add(['months', index, 'debts', loanId], `Unknown loan "${loanId}"`);
    }
    for (const categoryId of Object.keys(record.amounts)) {
      if (!categories.has(categoryId)) add(['months', index, 'amounts', categoryId], `Unknown category "${categoryId}"`);
    }
    for (const [categoryId, items] of Object.entries(record.items ?? {})) {
      if (!categories.has(categoryId)) add(['months', index, 'items', categoryId], `Unknown category "${categoryId}"`);
      const sum = items.reduce((total, item) => total + item.amount, 0);
      if (Math.abs(sum - (record.amounts[categoryId] ?? 0)) >= 0.005) add(['months', index, 'items', categoryId], 'The lines must add up to the amount of the category');
    }
    for (const categoryId of Object.keys(record.planned ?? {})) {
      if (!categories.has(categoryId)) add(['months', index, 'planned', categoryId], `Unknown category "${categoryId}"`);
    }
    for (const assetId of Object.keys(record.balances ?? {})) {
      if (!assets.has(assetId)) add(['months', index, 'balances', assetId], `Unknown asset "${assetId}"`);
    }
    if (record.closed && cashId && record.balances?.[cashId] === undefined) {
      add(['months', index, 'balances'], 'A closed month needs the cash balance');
    }
  });

  const closed = data.months.filter((m) => m.closed).map((m) => monthIndex(m.month)).sort((a, b) => a - b);
  for (let i = 1; i < closed.length; i++) {
    if (closed[i] !== closed[i - 1]! + 1) {
      add(['months'], 'Closed months must be consecutive');
      break;
    }
  }
  const lastClosed = closed[closed.length - 1];
  if (lastClosed !== undefined && data.months.some((m) => !m.closed && monthIndex(m.month) < lastClosed)) {
    add(['months'], 'A forecast month cannot come before a closed month');
  }

  const scenarios = new Map(data.scenarios.map((s) => [s.id, s]));
  if (data.scenarios[0]?.parentId) add(['scenarios', 0, 'parentId'], 'The first scenario is the base and has no parent');
  data.scenarios.forEach((scenario, index) => {
    const path = ['scenarios', index];
    if (scenario.parentId) {
      const parent = scenarios.get(scenario.parentId);
      if (!parent || parent.id === scenario.id || parent.parentId) add([...path, 'parentId'], 'The parent must be a scenario without a parent');
    }
    for (const repeated of duplicates([...scenario.rules, ...scenario.events, ...scenario.assetGrowth].map((item) => item.id))) {
      add(path, `Duplicate id "${repeated}" in scenario "${scenario.id}"`);
    }
    for (const repeated of duplicates(scenario.rules.map((r) => `${r.categoryId} from ${r.from}`))) {
      add([...path, 'rules'], `More than one rule for ${repeated}`);
    }
    for (const repeated of duplicates(scenario.assetGrowth.map((g) => `${g.assetId} from ${g.from}`))) {
      add([...path, 'assetGrowth'], `More than one growth rate for ${repeated}`);
    }
    scenario.rules.forEach((rule, ruleIndex) => {
      if (!categories.has(rule.categoryId)) add([...path, 'rules', ruleIndex, 'categoryId'], `Unknown category "${rule.categoryId}"`);
      if (rule.monthlyAmount === undefined && rule.annualGrowth === undefined && rule.growsWithInflation === undefined) add([...path, 'rules', ruleIndex], 'A rule needs an amount or a growth rate');
    });
    scenario.events.forEach((event, eventIndex) => {
      const eventPath = [...path, 'events', eventIndex];
      if (!categories.has(event.categoryId)) add([...eventPath, 'categoryId'], `Unknown category "${event.categoryId}"`);
      if (event.basedOnCategoryId && !categories.has(event.basedOnCategoryId)) add([...eventPath, 'basedOnCategoryId'], `Unknown category "${event.basedOnCategoryId}"`);
      if (event.recurrence === 'yearly' && !event.monthsOfYear?.length) add([...eventPath, 'monthsOfYear'], 'A yearly event needs at least one month');
      if (event.until && event.until < event.from) add([...eventPath, 'until'], 'The end cannot come before the start');
    });
    (scenario.repayments ?? []).forEach((repayment, repaymentIndex) => {
      const repaymentPath = [...path, 'repayments', repaymentIndex];
      if (!loans.has(repayment.loanId)) add([...repaymentPath, 'loanId'], `Unknown loan "${repayment.loanId}"`);
      if (repayment.until && repayment.until < repayment.from) add([...repaymentPath, 'until'], 'The end cannot come before the start');
    });
    (scenario.sweeps ?? []).forEach((sweep, sweepIndex) => {
      const sweepPath = [...path, 'sweeps', sweepIndex];
      if (!loans.has(sweep.loanId)) add([...sweepPath, 'loanId'], `Unknown loan "${sweep.loanId}"`);
      if (sweep.until && sweep.until < sweep.from) add([...sweepPath, 'until'], 'The end cannot come before the start');
    });
    scenario.assetGrowth.forEach((growth, growthIndex) => {
      if (assets.get(growth.assetId)?.kind !== 'investment') add([...path, 'assetGrowth', growthIndex, 'assetId'], 'Growth applies to investment assets only');
    });
  });

  for (const repeated of duplicates((data.goals ?? []).map((g) => g.id))) add(['goals'], `Duplicate goal id "${repeated}"`);
  (data.goals ?? []).forEach((goal, index) => {
    if (goal.kind === 'emergency') {
      if (goal.months === undefined) add(['goals', index, 'months'], 'An emergency goal needs a number of months');
    } else if (goal.amount === undefined) {
      add(['goals', index, 'amount'], 'The goal needs an amount');
    }
    if (goal.kind === 'asset' && !assets.has(goal.assetId ?? '')) add(['goals', index, 'assetId'], 'An asset goal needs an asset');
  });

  return issues;
}

export const dataSchema = baseDataSchema.superRefine((data, context) => {
  for (const issue of integrityIssues(data)) {
    context.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  }
});

export class InvalidDataError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid data file: ${problems.slice(0, 5).join('; ')}`);
    this.name = 'InvalidDataError';
  }
}

type Migration = (raw: Record<string, unknown>) => Record<string, unknown>;

/** migrations[n] upgrades a file from schema version n + 1 to n + 2. */
const migrations: Migration[] = [];

/** Upgrades an older file to the current schema and validates it. Throws InvalidDataError. */
export function parseData(raw: unknown): FinplanData {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new InvalidDataError(['The file is not a Finplan data object']);
  }
  let current = raw as Record<string, unknown>;
  const version = current.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new InvalidDataError(['Missing or invalid schemaVersion']);
  }
  if (version > CURRENT_SCHEMA_VERSION) {
    throw new InvalidDataError([`The file was written by a newer version of Finplan (schema ${version}). Update the app.`]);
  }
  for (let from = version; from < CURRENT_SCHEMA_VERSION; from++) {
    current = migrations[from - 1]!(current);
  }
  const result = dataSchema.safeParse(current);
  if (!result.success) {
    throw new InvalidDataError(result.error.issues.map((issue) => `${issue.path.join('.') || 'file'}: ${issue.message}`));
  }
  return result.data;
}

export function emptyData(horizon: string): FinplanData {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    revision: 0,
    updatedAt: new Date(0).toISOString(),
    settings: { horizon },
    categories: [],
    assets: [{ id: 'cash', name: 'Conta', kind: 'cash' }],
    months: [],
    scenarios: [{ id: 'base', name: 'Base', rules: [], events: [], assetGrowth: [] }],
  };
}
