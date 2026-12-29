# AGENTS.md

Guidance for AI agents working in this repository.

Overlap shows what an investment portfolio actually holds. A user enters ETF tickers and share counts, and the app looks through each fund to show true exposure by top holdings, sector, country and currency.

Two codebases share one Postgres table, `public.etf_holdings`:

- **`data/` (Python):** downloads each ETF's holdings from Monday to Saturday and upserts them. This is the only writer.
- **`src/` (Next.js, TypeScript):** reads holdings, fetches live prices and calculates exposure. It never writes.

**Current Scope:** ASX-listed ETFs from Betashares, iShares AU and Vanguard AU. `data/etfs.json` is the list of supported funds.

## Safety Rules

These must be followed under all circumstances, there are no exceptions.

- **Never write to the production database.** The owner reviews and runs all SQL and schema changes. Provide the SQL instead of executing it.
- **`data/sync.py` writes to whatever `SUPABASE_DB_URL` points at.** Locally that is usually production, through `data/.env.local`. Don't run it unless asked.
- **Pytest truncates `etf_holdings`.** Export a localhost `SUPABASE_DB_URL` first. Never remove the host check in `data/tests/conftest.py`.
- **Never expose secrets.** `src/utils/supabase.ts` uses the service role key, so it must never reach a client component. Don't ever commit `.env*` files.

## Commands

Always use `pnpm` and `uv` for managing packages.

```bash
# App (from the repo root)
pnpm install
pnpm dev
pnpm lint
pnpm exec next typegen && pnpm exec tsc --noEmit
pnpm exec vitest run --exclude "**/*.integration.test.ts"   # no DB needed
pnpm dlx shadcn@latest add <component>

# Pipeline (from data/)
uv sync --locked
docker run --rm -d -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16
export SUPABASE_DB_URL=postgresql://postgres:postgres@localhost:5432/postgres
uv run pytest -v
```

- `portfolio.integration.test.ts` reads the production database through a read-only role and runs only in GitHub Actions. Don't run it locally.
- If `tsc` reports missing routes under `.next/`, those are stale generated types. Delete `.next` and run `next typegen` again.

## Layout

| Path | Purpose |
|---|---|
| `data/sync.py` | Fetch functions per issuer, `normalize()`, `upsert()` and the main loop |
| `data/utils.py` | HTTP helper, config loading, CSV block splitting, country and currency lookup |
| `data/etfs.json` | Supported ETFs per issuer, including the `hedged` flag |
| `data/gics.json` | Vanguard sub-industry → one of the 11 GICS sectors (Vanguard only) |
| `data/countries.json` | Issuer country spelling → the one name stored in the database (all issuers) |
| `src/app/api/portfolio/route.ts` | `POST` endpoint that returns every grouping in one response |
| `src/app/api/health/route.ts` | `GET` endpoint that only checks the database is reachable. Doesn't need tests |
| `src/lib/api.ts` | Validation, data loading and exposure calculations |
| `src/types/api.types.ts` | Shared types, imported from `@/types` |
| `src/utils/postgres.ts` | `sql` client for server-side queries |
| `src/tests/` | Vitest suites, with shared fixtures in `fixtures/` |

The dashboard in `src/app/page.tsx` is still the shadcn template with placeholder data from `src/app/data.json`. It isn't connected to the API yet.

## Data Model

`etf_holdings` has one row per holding per ETF: `etf_ticker, holding_ticker, holding_name, sector, country, currency, weight, timestamp`. It is unique on `(etf_ticker, holding_ticker, holding_name)`.

- **Tickers:** ASX ETFs are stored with Yahoo's `.AX` suffix (`VAS.AX`). US-listed ETFs, planned for later, will have no suffix. The same string is used in requests, the database and Yahoo, so don't add a translation step.
- **`weight` is a percentage (0–100), rather than a fraction.** The column is `numeric`, which `postgres` returns as a **string** at runtime. Always select it as `weight::float8 AS weight` so it matches the `number` in `Row`, or `+` will join strings.
- **Weights may not add up to exactly 100** because of cash, derivatives and rounding. Don't rescale them to hide this.
- **No database views and no prices table.** Aggregation happens in TypeScript.

## API

`POST /api/portfolio` takes `[{ "ticker": "VAS.AX", "shares": 100 }]` and returns `top_holdings`, `sectors`, `countries`, `currencies` and `timestamp`. Each top holding has `sources`, which splits its weight by ETF.

`parse` → `loadPortfolio` → `getContributions` → `getTopHoldings` / `groupBy`

- Keep it to one route with one SQL query and one batched Yahoo call.
- `getContributions` returns `Row[]`, one entry per ETF and holding. `getTopHoldings` merges those by ticker and sector into `Holding[]`, because different companies can share a ticker (`SAN` is Santander and Sanofi). Don't add country to the match, as issuers often disagree on it and the same company would be listed twice. A merged holding takes its name and country from its largest contribution.
- `timestamp` is the oldest sync time of the ETFs in the portfolio, not the time of the request. A fund that fails to sync keeps its old rows, so this shows when data is stale.
- The Yahoo call stops after 10 seconds. Keep that limit, as a stalled request never finishes and blocks later ones too.
- Missing or zero prices must throw errors or exceptions. Never default a price to 0, because it silently skews every other weight.
- Invalid inputs and unsupported ETFs return 400. Pricing and database failures return 500, and tests rely on this.
- Throw `ClientError` for messages the client should see. Any other error is logged and returned as a generic 500, so database and Yahoo details never leak.
- `parse` limits portfolios to 100 positions and 1 billion shares each, so values can't overflow.
- Give sorted results a tiebreaker so equal weights keep a stable order.

## Pipeline

- **Funds are independent.** One failure must not stop the others, and the run exits with an error at the end if any failed. Never fill one fund's missing data from another fund.
- **Partial fetches are rejected.** `upsert()` raises if a fund returns fewer than 90% of its stored rows, leaving existing data untouched.
- **Stale holdings are deleted** per fund after each successful upsert (i.e. fund rebalancing).
- **Hedged funds** have every holding's currency set to `AUD`. Everything else stays the same.
- **`normalize()` standardises labels.** Spaces and slashes in tickers become `.` (`BRK/B` → `BRK.B`), and `countries.json` maps issuer spellings to one name (`Britain` → `United Kingdom`). If an issuer spells a country differently, add it there. Never strip the separator, or BAE (`BA/`) becomes Boeing (`BA`).
- **`normalize()` drops rows** with no sector, no country or a weight of 0 or less. This removes negative currency forwards, so a hedged fund can total slightly over 100%.

### Issuer quirks

- **Betashares:** tickers include an exchange suffix (`BHP AT`), so keep only the first part.
- **iShares:** feeder funds such as IVV publish several blocks in one CSV. Always use the last. Product pages block scripts, so each fund's product ID and slug are stored in `etfs.json`.
- **Vanguard:** sectors arrive as sub-industries. If the log shows "Unmapped sectors", add them to `gics.json`, or those holdings are dropped. Some holdings have no ticker and fall back to the name.
- **Vanguard limit:** the API returns at most 1,500 rows and ignores `offset`. Don't add larger funds such as VTS until this is solved.
- **403 errors in GitHub Actions** usually mean the issuer is blocking the runner, not that the parser is broken.

### Adding an ETF or issuer

1. For an existing issuer, add an entry to `etfs.json`. No code change is needed.
2. For a new issuer, first confirm its holdings file lists **sector and country for each holding**. Global X was removed and VanEck was ruled out because theirs don't.
3. Add a `fetch_holdings_<issuer>_aus` function, register it in `ISSUERS_AUS`, and test it by monkeypatching `sync._get`.

## Code style

- **Keep changes small.** Don't add files, helpers or dependencies unless they're needed. Ask before a larger refactor.
- **Python:** 4 spaces. Pipeline logic stays in `sync.py` and `utils.py`. Prefer one chained pandas expression over intermediate variables. Resolve file paths with `Path(__file__).parent`.
- **TypeScript:** 2 spaces, double quotes, `@/` imports, explicit return types on exported `lib` functions.
- **Index files:** never re-export `supabase` or `sql` from one. Importing it creates a client immediately, which has broken CI before.
- **Comments:** a short line above each function saying what it does or why.
- **Commits:** `type: Past-tense summary.`, for example `fix: Fixed missing sector for Vanguard ETFs.`

## Testing

- Unit tests use fixed fixtures and hand-calculated values. Integration tests compare live data with a separate reference calculation.
- Don't import `lib/api.ts` functions into it, or a bug would appear on both sides and still pass. The integration test imports `loadPortfolio` only to check the app's own query.
- Invalid inputs and unsupported ETFs both return 400, so check the message as well as the status.
- Use at least two ETFs when testing shares or prices. A single ETF is always 100% of the portfolio, so wrong values still pass.
- `lib/api.ts` creates its Yahoo client on import, so `vi.mock` factories must not use imported fixtures immediately. Use `vi.hoisted`, or wrap the call: `quote: (symbols) => mockQuote(symbols)`.
- When changing `etf_holdings`, update the copy of its schema in `conftest.py`.
- Pushing to `main` runs type checks, Vitest and Pytest. There are no pull request checks, so run the local ones before pushing.

## Not being built yet

Don't start these unless asked: individual shares, US-listed ETFs, and look-through for ETFs that hold other ETFs (such as DHHF).

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
