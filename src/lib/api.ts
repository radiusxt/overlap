import YahooFinance from "yahoo-finance2";
import { Group, Holding, Json, PortfolioProps, Position, Row } from "@/types";
import { sql } from "@/utils/postgres";


const yf = new YahooFinance();
const MAX_POSITIONS = 100;
const MAX_SHARES = 1_000_000_000;


/* Error Handling */

// An error message where it's safe to show the client
export class ClientError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}


/* Exposure Calculations */

// Rescale each ETF holding row so its `weight` is its share of the whole portfolio
export function getContributions({ portfolio, prices, holdings }: PortfolioProps): Row[] {
  const values = new Map(portfolio.map(position => {
    const price = prices.get(position.ticker);

    if (price === undefined) {
      throw new Error(`No price for ${position.ticker}`);
    }

    return [position.ticker, position.shares * price] as const;
  }));

  const totalValue = [...values.values()].reduce((sum, value) => sum + value, 0);

  if (totalValue === 0) {
    return [];
  }

  return holdings.map(h => ({
    ...h,
    weight: ((values.get(h.etf_ticker) ?? 0) / totalValue) * h.weight
  }));
}


// Returns a fund's oldest sync time
export function getTimestamp(holdings: Row[]): Date {
  return holdings.map(h => h.timestamp).reduce((oldest, t) => t < oldest ? t : oldest);
}


// Returns the top n underlying holdings and how much each ETF contributes to them
export function getTopHoldings(contributions: Row[], n = 10): Holding[] {
  const merged = new Map<string, Omit<Holding, "sources">>();

  // Funds can label a stock differently so largest contribution sets its name and country
  const sorted = [...contributions].sort((a, b) =>
    b.weight - a.weight ||
    a.etf_ticker.localeCompare(b.etf_ticker) ||
    a.holding_name.localeCompare(b.holding_name)
  );

  for (const c of sorted) {
    const key = `${c.holding_ticker}|${c.sector}`;
    const existing = merged.get(key);

    if (existing) {
      existing.weight += c.weight;

    } else {
      merged.set(key, {
        holding_ticker: c.holding_ticker,
        holding_name: c.holding_name,
        sector: c.sector,
        country: c.country,
        weight: c.weight,
      });
    }
  }

  return [...merged.values()]
    .sort((a, b) =>
      b.weight - a.weight ||
      a.holding_ticker.localeCompare(b.holding_ticker) ||
      a.sector.localeCompare(b.sector)
    )
    .slice(0, n)
    .map(h => ({
      ...h,
      sources: groupBy(contributions.filter(c =>
        c.holding_ticker === h.holding_ticker && c.sector === h.sector
      ), "etf_ticker"),
    }));
}


// Sum contributions by sector, country, currency or ETF and order by largest first
export function groupBy(
  contributions: Row[],
  field: "sector" | "country" | "currency" | "etf_ticker"
): Group[] {
  const totals = new Map<string, number>();

  for (const contribution of contributions) {
    const key = contribution[field];
    totals.set(key, (totals.get(key) ?? 0) + contribution.weight);
  }

  return [...totals].map(([name, weight]) => ({ name, weight }))
    .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name));
}


/* Portfolio Loading and Validation */

// Fetch ETF holdings and live prices for every ticker in the portfolio
export async function loadPortfolio(portfolio: Position[]): Promise<PortfolioProps> {
  const tickers = portfolio.map(p => p.ticker);
  const prices = new Map<string, number>();

  // Wait for both, so a Yahoo failure can't hide an unsupported ticker
  const [holdingsResult, quotesResult] = await Promise.allSettled([
    // `numeric` columns are returned as strings, so cast weight to a number
    sql<Row[]>`
      SELECT etf_ticker, holding_ticker, holding_name,
        sector, country, currency, weight::float8 AS weight, "timestamp"
      FROM etf_holdings
      WHERE etf_ticker = ANY(${tickers})
    `,
    yf.quote(tickers, {}, { fetchOptions: { signal: AbortSignal.timeout(10_000) } }),
  ]);

  if (holdingsResult.status === "rejected") {
    throw holdingsResult.reason;
  }

  const holdings = holdingsResult.value;
  const covered = new Set(holdings.map(h => h.etf_ticker));
  const unsupported = tickers.filter(ticker => !covered.has(ticker));

  if (unsupported.length > 0) {
    throw new ClientError(`Unsupported ETFs: ${unsupported.join(", ")}`, 400);
  } else if (quotesResult.status === "rejected") {
    throw quotesResult.reason;
  }

  for (const quote of quotesResult.value) {
    if (quote.regularMarketPrice) {
      prices.set(quote.symbol, quote.regularMarketPrice);
    }
  }

  // If a ticker is missed, fail loudly since it throws off exposure calculations
  const missing = tickers.filter(ticker => !prices.has(ticker));

  if (missing.length > 0) {
    throw new ClientError(`No pricing data available for: ${missing.join(", ")}`, 500);
  }

  return { portfolio, prices, holdings };
}


// Validate raw request JSON and normalise it
export function parse(input: Json): Position[] {
  if (!Array.isArray(input) || input.length === 0) {
    throw new ClientError("Portfolio must contain at least 1 position.", 400);
  } else if (input.length > MAX_POSITIONS) {
    throw new ClientError(`Portfolio can't contain more than ${MAX_POSITIONS} positions.`, 400);
  }

  const sharesByTicker = new Map<string, number>();

  for (const p of input) {
    const position = typeof p === "object" && p !== null && !Array.isArray(p) ? p : {};
    const shares = typeof position.shares === "number" ? position.shares : NaN;
    const ticker = typeof position.ticker === "string"
      ? position.ticker.trim().toUpperCase() : "";

    if (!ticker || !Number.isFinite(shares) || shares <= 0 || shares > MAX_SHARES) {
      throw new ClientError(`Invalid position: ${JSON.stringify(p)}`, 400);
    }

    // Merge duplicate tickers by summing their shares
    sharesByTicker.set(ticker, (sharesByTicker.get(ticker) ?? 0) + shares);
  }

  return [...sharesByTicker].map(([ticker, shares]) => ({ ticker, shares }));
}
