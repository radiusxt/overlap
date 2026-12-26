import { Holding, PortfolioProps, Position, Row } from "@/types";
import { sql } from "@/utils/postgres";
import YahooFinance from "yahoo-finance2";


const yf = new YahooFinance();

/* Utility Functions */

// Validate raw request JSON and normalise it
export function parse(input: unknown): Position[] {
  if (!Array.isArray(input) || input.length === 0) {
    throw new Error(`Portfolio must contain at least 1 position.`);
  }

  const sharesByTicker = new Map<string, number>();

  for (const p of input) {
    const ticker = typeof p?.ticker === "string"
      ? p.ticker.trim().toUpperCase() : "";

    if (!ticker || !Number.isFinite(p.shares) || p.shares <= 0) {
      throw new Error(`Invalid position: ${JSON.stringify(p)}`);
    }

    // Merge duplicate tickers by summing their shares
    sharesByTicker.set(ticker, (sharesByTicker.get(ticker) ?? 0) + p.shares);
  }

  return [...sharesByTicker].map(([ticker, shares]) => ({ ticker, shares }));
}

// Fetch ETF holdings and live prices for every ticker in the portfolio
export async function loadPortfolio(portfolio: Position[]): Promise<PortfolioProps> {
  const tickers = portfolio.map(p => p.ticker);
  const prices = new Map<string, number>();
  const [holdings, quotes] = await Promise.all([
    sql<Row[]>`
      SELECT etf_ticker, holding_ticker, holding_name,
        sector, country, currency, weight
      FROM etf_holdings
      WHERE etf_ticker = ANY(${tickers})
    `,
    yf.quote(tickers),
  ]);

  const covered = new Set(holdings.map(h => h.etf_ticker));
  const unsupported = tickers.filter(ticker => !covered.has(ticker));

  if (unsupported.length > 0) {
    throw new Error(`Unsupported ETFs: ${unsupported.join(", ")}`);
  }

  for (const quote of quotes) {
    if (quote.regularMarketPrice) {
      prices.set(quote.symbol, quote.regularMarketPrice);
    }
  }

  // If a ticker is missed, fail loudly since it throws off exposure calculations
  const missing = tickers.filter(ticker => !prices.has(ticker));

  if (missing.length > 0) {
    throw new Error(`No pricing data available for: ${missing.join(", ")}`);
  }

  return { portfolio, prices, holdings };
}

// Sum contributions by sector, country or currency and order by largest first
export function groupBy(
  contributions: Row[],
  field: "sector" | "country" | "currency"
): { name: string; weight: number }[] {
  const totals = new Map<string, number>();

  for (const contribution of contributions) {
    const key = contribution[field];
    totals.set(key, (totals.get(key) ?? 0) + contribution.weight);
  }

  return [...totals].map(([name, weight]) => ({ name, weight }))
    .sort((a, b) => b.weight - a.weight);
}

/* API Functions */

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

// Returns the top n underlying holdings
export function getTopHoldings(contributions: Row[], n = 10): Holding[] {
  const tickers = new Map<string, Holding>();

  for (const c of contributions) {
    const existing = tickers.get(c.holding_ticker);

    if (existing) {
      existing.weight += c.weight;

    } else {
      tickers.set(c.holding_ticker, {
        holding_ticker: c.holding_ticker,
        holding_name: c.holding_name,
        sector: c.sector,
        country: c.country,
        weight: c.weight,
      });
    }
  }

  return [...tickers.values()]
    .sort((a, b) => b.weight - a.weight || a.holding_ticker.localeCompare(b.holding_ticker))
    .slice(0, n);
}
