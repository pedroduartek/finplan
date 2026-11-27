# Finplan

A local household finance planner that replaces the usual budget spreadsheet. It runs on your own computer, keeps everything in one JSON file, and never sends data anywhere.

## What it does

- **Monthly close.** Once a month you type what actually came in, what went out and the balance of each account. Closed months are history: nothing you change later rewrites them.
- **Assumptions with a start date.** A budget rule says "from this month on, this category is this much, growing this much a year". Changing your mind adds a new rule from a new month, so the past stays as it was.
- **Events.** One-off or yearly amounts such as a bonus, an insurance bill or a big purchase.
- **Scenarios.** A scenario inherits the base plan and stores only what differs, so you can compare "what if" side by side.
- **Projection.** Net worth, accounts and investments projected month by month up to a horizon you choose, with a year by year table.
- **Dashboard.** Net worth over time, the last twelve months, and last month's expenses against the average.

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

To move to another computer: export the file on the Dados screen, clone this repository there, run it, and import the file.

| Variable | Default | Meaning |
| --- | --- | --- |
| `FINPLAN_DIR` | `~/.finplan` | Folder that holds the data file and backups |
| `FINPLAN_PORT` | `4780` | Port of the local server |

The server listens on `127.0.0.1` only and rejects requests from other hosts or origins.

## How it is built

- `src/domain`: the data schema (Zod) and a pure projection engine. The file stores only what was observed or decided; everything else is derived.
- `src/server`: a small Hono server that reads and writes the file atomically, with revision checks and backups.
- `src/web`: the React interface (Vite, Recharts).

## Development

```sh
pnpm dev     # server and Vite with reload, on http://127.0.0.1:4781
pnpm check   # type check, tests and build
```

## License

MIT
