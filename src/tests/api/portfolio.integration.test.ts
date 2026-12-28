/**
 * Integration tests for api/portfolio/route.ts
 * 
 * This tests whether the pipeline from SQL query to
 * ticker matching behave the way the code assumes.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/portfolio/route";
import { MOCK_PORTFOLIOS, MOCK_PRICES, mockQuote } from "@/tests/fixtures";
import { Holding, PortfolioProps, Position, Row } from "@/types";
import { sql } from "@/utils/postgres";


// Mock Yahoo Finance
vi.mock("yahoo-finance2", () => ({
  default: vi.fn().mockImplementation(function () {
    return { quote: (symbols: string[]) => mockQuote(symbols) };
  }),
}));


const PRICES = new Map(Object.entries(MOCK_PRICES));
const TICKERS = ["IHVV.AX", "IVV.AX", "NDQ.AX", "VAS.AX"];
type Group = { name: string; weight: number };
type GroupKey = "sector" | "country" | "currency";
let holdings: Row[];
const GROUPINGS: [field: string, key: GroupKey][] = [
  ["sectors", "sector"],
  ["countries", "country"],
  ["currencies", "currency"],
];


/* API Requests */

function buildRequest(portfolio: Position[]): Request {
  return new Request("http://localhost/api/portfolio", {
    method: "POST",
    body: JSON.stringify(portfolio),
  });
}


async function postPortfolio(portfolio: Position[]) {
  const response = await POST(buildRequest(portfolio));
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
      existing.weight += c.weight;
    } else {
      aggregated.push({
        holding_ticker: c.holding_ticker,
        holding_name: c.holding_name,
        sector: c.sector,
        country: c.country,
        weight: c.weight,
      });
    }
  }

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
      sector, country, currency, weight::float8 AS weight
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
  it.each([
    ["Portfolio 1", MOCK_PORTFOLIOS.p1],
    ["Portfolio 2", MOCK_PORTFOLIOS.p2],
    ["Portfolio 3", MOCK_PORTFOLIOS.p3],
    ["Portfolio 4", MOCK_PORTFOLIOS.p4],
  ])("%s: matches the reference calculation over live holdings", async (_label, portfolio) => {
    const response = await POST(buildRequest(portfolio));
    const body = await response.json();

    expect(response.status).toBe(200);

    const expected = getExpectedTopHoldings(
      getExpectedContributions({ portfolio, prices: PRICES, holdings })
    );

    expect(body.top_holdings).toHaveLength(expected.length);

    expected.forEach((exp, i) => {
      expect(body.top_holdings[i].holding_ticker, `rank ${i + 1}`).toBe(exp.holding_ticker);
      expect(body.top_holdings[i].sector, `${exp.holding_ticker} sector`).toBe(exp.sector);
      expect(body.top_holdings[i].weight, `${exp.holding_ticker} weight`)
        .toBeCloseTo(exp.weight, 6);
    });
  });

  it("returns a well-formed ranking for live holdings", async () => {
    const response = await POST(buildRequest(MOCK_PORTFOLIOS.p4));
    const { top_holdings } = await response.json();
    const weights: number[] = top_holdings.map((h: { weight: number }) => h.weight);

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
  it.each([
    ["Portfolio 1", MOCK_PORTFOLIOS.p1],
    ["Portfolio 2", MOCK_PORTFOLIOS.p2],
    ["Portfolio 3", MOCK_PORTFOLIOS.p3],
    ["Portfolio 4", MOCK_PORTFOLIOS.p4],
  ])("%s: matches the reference calculation over live holdings", async (_label, portfolio) => {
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
  it("returns weights as numbers", () => {
    expect(holdings.filter((h) => typeof h.weight !== "number")).toEqual([]);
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
