# Finplan

A local household finance planner that replaces the usual budget spreadsheet. It runs on your own computer, keeps everything in one JSON file, and never sends data anywhere.

## What it does

- **Monthly close.** Once a month you type what actually came in, what went out and the balance of each account. Closed months are history: nothing you change later rewrites them.
- **Assumptions with a start date.** A budget rule says "from this month on, this category is this much, growing this much a year". Changing your mind adds a new rule from a new month, so the past stays as it was.
- **Events.** One-off or yearly amounts such as a bonus, an insurance bill or a big purchase.
- **Named lines.** A category of one-off income or spending can be filled as lines with a description and an amount each, with past descriptions suggested, and the sheet shows the lines behind a figure when the pointer rests on it.
- **Scenarios.** A scenario inherits the base plan and stores only what differs, so you can compare "what if" side by side.
- **Projection.** Net worth, accounts and investments projected month by month up to a horizon you choose, with a year by year table.
- **Analysis.** Charts that look for patterns in the closed months: savings rate with its trend, where each month's income went, a heat map of every expense category against its own average, the change against the year before, plan against actual by category, what moved net worth, money put into investments against their balance, and how many months of spending the cash account covers.
- **Sheet.** Every figure of every month in one wide table, months across and one line per category, total and balance, as the spreadsheet used to show them.
- **Dashboard.** Net worth over time, the last twelve months, and last month's expenses against the average. It warns when a month has ended and is not closed yet.
- **Plan against actual.** Closing a month keeps what the plan gave for it, so each category can be compared with its plan afterwards.
- **Year review.** A closed year against the year before and against the plan, what moved net worth (saved, investment gains, unexplained), and what each investment really returned next to the rate you assumed.
- **Goals.** An emergency fund in months of spending, a balance to reach in an account, or a net worth target, each with progress and the month the projection gets there.
- **Loans.** A loan has a debt, a last instalment and interest rates with a start month. The instalment is worked out again when the rate changes and is added to the budget of the category that pays it. Net worth counts the home at its value minus the debt, and the home can be valued again from any month on without changing earlier months, staying fixed from there, rising with inflation or gaining the interest the loan costs as contracted, and the accounts and investments alone are shown beside it as financial net worth. Each scenario can repay capital ahead of schedule, once, every month, or once a year with whatever the account holds above an amount, and the screen compares what each one costs in interest and fees.
- **Today's money.** With an inflation rate set, the projection can be shown in today's euros. Single years can have their own rate, such as a forecast for next year, and a budget rule can grow with inflation instead of a fixed rate.
- **"What if".** A table of what one change (a point of growth, 100 € a month) does to net worth over the years.

The interface is in Portuguese (Portugal).

## Run it

Requires Node 24 and pnpm 10.

```sh
pnpm install
pnpm start
```

Then open http://127.0.0.1:4780. On first run you can import a data file, load a fictional example, or start empty.

## Where the data lives

One file, outside this repository: `~/.finplan/finplan.json`. Every save keeps the previous version in `~/.finplan/backups` (the 20 newest, plus one a day for 90 days), and any of them can be restored from the Dados screen.

Backups in the same folder do not survive a lost disk. On the Dados screen you can name a second folder (another disk, or a folder that a sync tool watches): every save then copies the current file there, plus one copy per month. That choice is kept in `~/.finplan/config.json`, apart from the data, and a failed copy never blocks a save.

To move to another computer: export the file on the Dados screen, clone this repository there, run it, and import the file.

| Variable | Default | Meaning |
| --- | --- | --- |
| `FINPLAN_DIR` | `~/.finplan` | Folder that holds the data file and backups |
| `FINPLAN_PORT` | `4780` | Port of the local server |

The server listens on `127.0.0.1` only and rejects requests from other hosts or origins.

## Cloud

The same app can run as a Cloudflare Worker (`src/worker`, config in `wrangler.jsonc`). The Worker serves the built web app from its assets and the API from an R2 bucket (`finplan-data`, one `finplan.json` plus backups). Cloudflare Access signs people in; the Worker also checks the Access token on every request, assets included, and only lets in the emails listed in the secret.

| Setting | Kind | Meaning |
| --- | --- | --- |
| `ACCESS_TEAM_DOMAIN` | var | Access team domain that issues the tokens |
| `ACCESS_AUD` | var | Audience tag of the Access application; empty denies every request |
| `ALLOWED_EMAILS` | secret | Comma-separated emails allowed in, case-insensitive |

```sh
pnpm exec wrangler secret put ALLOWED_EMAILS
pnpm run deploy    # vite build && wrangler deploy
```

To upload existing data once, before the first visit:

```sh
pnpm exec wrangler r2 object put finplan-data/finplan.json --file <path> --remote
```

## How it is built

- `src/domain`: the data schema (Zod) and a pure projection engine. The file stores only what was observed or decided; everything else is derived.
- `src/server`: a small Hono server that reads and writes the file atomically, with revision checks and backups.
- `src/web`: the React interface (Vite, Recharts).
- `src/worker`: the Cloudflare Worker entry, the R2 data store and the Access token check.

## Development

```sh
pnpm dev     # server and Vite with reload, on http://127.0.0.1:4781
pnpm check   # type check, tests and build
```

## License

MIT
