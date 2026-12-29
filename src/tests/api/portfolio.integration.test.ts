/**
 * Integration tests for api/portfolio/route.ts
 *
 * This tests whether the pipeline from SQL query to
 * ticker matching behave the way the code assumes.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/portfolio/route";
import { loadPortfolio } from "@/lib";
import { MOCK_PORTFOLIOS, MOCK_PRICES, mockQuote } from "@/tests/fixtures";
import { Group, Holding, PortfolioProps, Position, Row } from "@/types";
import { sql } from "@/utils/postgres";


// Mock Yahoo Finance
vi.mock("yahoo-finance2", () => ({
  default: vi.fn().mockImplementation(function () {
    return { quote: (symbols: string[]) => mockQuote(symbols) };
  }),
}));


const PORTFOLIOS: [name: string, portfolio: Position[]][] = [
  ["VAS only", MOCK_PORTFOLIOS.p1],
  ["IVV + VAS", MOCK_PORTFOLIOS.p2],
  ["IHVV + VAS", MOCK_PORTFOLIOS.p3],
  ["IVV + NDQ + VAS", MOCK_PORTFOLIOS.p4],
];
const PRICES = new Map(Object.entries(MOCK_PRICES));
const TICKERS = ["IHVV.AX", "IVV.AX", "NDQ.AX", "VAS.AX"];
type GroupKey = "sector" | "country" | "currency";
let holdings: Row[];
const GROUPINGS: [field: string, key: GroupKey][] = [
  ["sectors", "sector"],
  ["countries", "country"],
  ["currencies", "currency"],
];


/* API Requests */

async function postPortfolio(portfolio: Position[]) {
  const response = await POST(new Request("http://localhost/api/portfolio", {
    method: "POST",
    body: JSON.stringify(portfolio),
  }));
  return { status: response.status, body: await response.json() };
}


/* Assertions */

// Same groups (no duplicates, none missing, none extra), matching weights, largest first
function assertGroups(actual: Group[], expected: Map<string, number>, key: GroupKey) {
  const actualWeights = new Map(actual.map((g) => [g.name, g.weight]));
  const weights = actual.map((g) => g.weight);

  expect(actualWeights.size, `duplicate ${key} groups`).toBe(actual.length);
  expect([...actualWeights.keys()].sort()).toEqual([...expected.keys()].sort());

  expected.forEach((weight, name) => {
    expect(actualWeights.get(name), `${key} "${name}"`).toBeCloseTo(weight, 6);
  });

  expect(weights, `${key} groups should be sorted largest first`)
    .toEqual([...weights].sort((a, b) => b - a));
}


/* Reference Calculations */

// Independent reference implementation for getting the total contribution of each holding
// weighted by its total portfolio weight
function getExpectedContributions({ portfolio, prices, holdings }: PortfolioProps): Row[] {
  const values = portfolio.map((position) =>
    position.shares * prices.get(position.ticker)!
  );

  const totalValue = values.reduce((sum, value) => sum + value, 0);

  if (totalValue === 0) {
    return [];
  }

  const portfolioShare = new Map(
    portfolio.map((p, i) => [p.ticker, values[i] / totalValue])
  );

  // Only ETFs in the portfolio contribute (the route only queries those)
  return holdings.filter((holding) => portfolioShare.has(holding.etf_ticker)).map((holding) => ({
      ...holding, weight: portfolioShare.get(holding.etf_ticker)! * holding.weight
    })
  );
}


function getExpectedGroups(props: PortfolioProps, key: GroupKey) {
  return sumWeightsBy(getExpectedContributions(props), key);
}


// Independent reference implementation for getting top n holdings
// Rows are the same holding when both ticker and sector match
function getExpectedTopHoldings(contributions: Row[], n = 10): Holding[] {
  const aggregated: Holding[] = [];

  for (const c of contributions) {
    const existing = aggregated.find((h) =>
      h.holding_ticker === c.holding_ticker && h.sector === c.sector
    );

    if (existing) {
      const source = existing.sources.find((s) => s.name === c.etf_ticker);
      existing.weight += c.weight;

      if (source) {
        source.weight += c.weight;
      } else {
        existing.sources.push({ name: c.etf_ticker, weight: c.weight });
      }
    } else {
      aggregated.push({
        holding_ticker: c.holding_ticker,
        holding_name: c.holding_name,
        sector: c.sector,
        country: c.country,
        weight: c.weight,
        sources: [{ name: c.etf_ticker, weight: c.weight }],
      });
    }
  }

  aggregated.forEach((h) =>
    h.sources.sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name))
  );

  return aggregated
    .sort((a, b) =>
      b.weight - a.weight ||
      a.holding_ticker.localeCompare(b.holding_ticker) ||
      a.sector.localeCompare(b.sector)
    )
    .slice(0, n);
}


function sumWeights(groups: Group[]): number {
  return groups.reduce((sum, g) => sum + g.weight, 0);
}


function sumWeightsBy(rows: Row[], key: keyof Row): Map<string, number> {
  const totals = new Map<string, number>();

  for (const row of rows) {
    const name = String(row[key]);
    totals.set(name, (totals.get(name) ?? 0) + row.weight);
  }

  return totals;
}


/* Test Suite */

beforeAll(async () => {
  holdings = await sql<Row[]>`
    SELECT etf_ticker, holding_ticker, holding_name,
      sector, country, currency, weight::float8 AS weight, "timestamp"
    FROM etf_holdings
    WHERE etf_ticker = ANY(${TICKERS})
  `;

  // Fail loudly rather than let every test below "pass" against an empty result set
  for (const ticker of TICKERS) {
    const count = holdings.filter((h) => h.etf_ticker === ticker).length;

    if (count === 0) {
      throw new Error(`
        No live etf_holdings rows found for ${ticker}.
        Check the DB/sync state before trusting this suite.
      `);
    }
  }
}, 30_000);

afterAll(async () => {
  await sql.end();
});


describe("Integration tests for POST /api/portfolio", () => {
  it.each(PORTFOLIOS)("%s: matches the reference calculation over live holdings", async (_name, portfolio) => {
    const { status, body } = await postPortfolio(portfolio);
    const expected = getExpectedTopHoldings(
      getExpectedContributions({ portfolio, prices: PRICES, holdings })
    );

    expect(status).toBe(200);
    expect(body.top_holdings).toEqual(expected.map(({ holding_ticker, sector, weight, sources }) =>
      expect.objectContaining({
        holding_ticker, sector, weight: expect.closeTo(weight, 6),
        sources: sources.map((s) => ({ name: s.name, weight: expect.closeTo(s.weight, 6) })),
      })
    ));
  });

  it("returns a well-formed ranking for live holdings", async () => {
    const { body } = await postPortfolio(MOCK_PORTFOLIOS.p4);
    const weights: number[] = body.top_holdings.map((h: { weight: number }) => h.weight);

    expect(weights).toEqual([...weights].sort((a, b) => b - a));
    expect(weights.every((w) => w > 0)).toBe(true);
    // Shares of the portfolio can't exceed 100%; small tolerance for issuer rounding
    expect(weights.reduce((sum, w) => sum + w, 0)).toBeLessThanOrEqual(100.5);
  });

  it("rejects an ETF with no live holdings", async () => {
    const { status, body } = await postPortfolio([{ ticker: "FAKE.AX", shares: 10 }]);

    expect(status).toBe(400);
    expect(body.message).toBe("Unsupported ETFs: FAKE.AX");
  });
});


describe.each(GROUPINGS)("Integration tests for %s grouping", (field, key) => {
  it.each(PORTFOLIOS)("%s: matches the reference calculation over live holdings", async (_name, portfolio) => {
    const { status, body } = await postPortfolio(portfolio);

    expect(status).toBe(200);
    assertGroups(body[field], getExpectedGroups({ portfolio, prices: PRICES, holdings }, key), key);
  });

  it("returns well-formed groups for live holdings", async () => {
    const { body } = await postPortfolio(MOCK_PORTFOLIOS.p4);
    const groups: Group[] = body[field];

    expect(groups.length).toBeGreaterThan(0);
    // Assert on the offending rows so a failure shows exactly what's wrong in the data
    expect(groups.filter((g) => String(g.name ?? "").trim() === "")).toEqual([]);
    expect(groups.filter((g) => !(Number(g.weight) > 0))).toEqual([]);
    // Small tolerance for issuer rounding, as in the top holdings check
    expect(sumWeights(groups)).toBeLessThanOrEqual(100.5);
  });
});


describe("Live data quality for groupings", () => {
  it("returns the sync time of the portfolio's oldest ETF", async () => {
    const tickers = MOCK_PORTFOLIOS.p4.map((p) => p.ticker);
    const { body } = await postPortfolio(MOCK_PORTFOLIOS.p4);
    const times = holdings.filter((h) => tickers.includes(h.etf_ticker))
      .map((h) => h.timestamp.getTime()).sort((a, b) => a - b);

    expect(body.timestamp).toBe(new Date(times[0]).toISOString());
  });

  it("loads weights as numbers", async () => {
    const loaded = await loadPortfolio(MOCK_PORTFOLIOS.p4);

    expect(loaded.holdings.filter((h) => typeof h.weight !== "number")).toEqual([]);
  });

  it("returns three-letter currency codes", async () => {
    const { body } = await postPortfolio(MOCK_PORTFOLIOS.p4);
    const invalid = body.currencies.filter(
      (c: { name: string }) => !/^[A-Z]{3}$/.test(c.name)
    );

    expect(invalid).toEqual([]);
  });

  it("every grouping accounts for the same total exposure", async () => {
    const { body } = await postPortfolio(MOCK_PORTFOLIOS.p4);
    const totals = GROUPINGS.map(([field]) => sumWeights(body[field]));

    totals.forEach((total) => expect(total).toBeCloseTo(totals[0], 6));
  });
});
