/**
 * Unit tests for api/portfolio/route.ts
 *
 * This tests on whether the math behind the logic is correct on producing exact outputs.
 */ 

import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/portfolio/route";
import { loadPortfolio } from "@/lib";
import {
  MOCK_HOLDINGS,
  MOCK_PORTFOLIOS,
  mockQuote
} from "@/tests/fixtures";
import type { Holding, Json, Position } from "@/types";


// Mock DB
const { sql } = vi.hoisted(() => ({ sql: vi.fn() }));

vi.mock("@/utils/postgres", () => ({
  sql: sql.mockImplementation((strings: TemplateStringsArray, tickers: string[]) => {
    const isCast = strings.join("").includes("weight::float8");

    return Promise.resolve(
      MOCK_HOLDINGS.filter((h) => tickers.includes(h.etf_ticker))
        .map((h) => ({ ...h, weight: isCast ? h.weight : String(h.weight) }))
    );
  }),
}));

// Mock Yahoo Finance
const { quote } = vi.hoisted(() => ({ quote: vi.fn() }));

vi.mock("yahoo-finance2", () => ({
  default: vi.fn().mockImplementation(function () {
    return { quote };
  }),
}));


interface ExpectedHolding {
  holding_ticker: string;
  weight: number;
}


/* API Requests */

function buildRequest(portfolio: Json | Position[]): Request {
  return new Request("http://localhost/api/portfolio", {
    method: "POST",
    body: JSON.stringify(portfolio),
  });
}

async function postPortfolio(portfolio: Json | Position[]) {
  const response = await POST(buildRequest(portfolio));
  const body = await response.json();
  return { status: response.status, body };
}


/* Assertions */

function assertTopHoldings(actual: Holding[], expected: ExpectedHolding[]) {
  expect(actual).toHaveLength(expected.length);

  expected.forEach((exp, i) => {
    expect(actual[i].holding_ticker, `rank ${i + 1}`).toBe(exp.holding_ticker);
    expect(actual[i].weight, `${exp.holding_ticker} pct`).toBeCloseTo(exp.weight, 3);
  });
}


/* Test Suite */

beforeEach(() => {
  quote.mockReset();
  quote.mockImplementation(mockQuote);
  vi.spyOn(console, "error").mockReset().mockImplementation(() => {});
});


describe("Grouping", () => {
  it("groups currency exposure, with hedging removing USD", async () => {
    const unhedged = await postPortfolio(MOCK_PORTFOLIOS.p2);
    expect(unhedged.body.currencies).toEqual([
      { name: "USD", weight: expect.closeTo(22.8146, 3) },
      { name: "AUD", weight: expect.closeTo(21.7864, 3) },
    ]);

    const hedged = await postPortfolio(MOCK_PORTFOLIOS.p3);
    expect(hedged.body.currencies).toEqual([
      { name: "AUD", weight: expect.closeTo(44.1781, 3) },
    ]);
  });

  it("groups VAS by sector, largest first", async () => {
    const { body } = await postPortfolio(MOCK_PORTFOLIOS.p1);

    expect(body.sectors.slice(0, 3)).toEqual([
      { name: "Financials", weight: expect.closeTo(26.5, 3) },
      { name: "Materials", weight: expect.closeTo(11.1, 3) },
      { name: "Health Care", weight: expect.closeTo(6.0, 3) },
    ]);
  });
});


describe("Input Validation", () => {
  it("rejects a body that isn't valid JSON", async () => {
    const response = await POST(
      new Request("http://localhost/api/portfolio", { method: "POST", body: "not json" })
    );
    expect(response.status).toBe(400);
  });

  it.each([
    ["an object", { ticker: "VAS.AX", shares: 100 }],
    ["an empty array", []],
    ["null", null],
  ])("rejects a body that is %s", async (_label, body) => {
    expect((await postPortfolio(body)).status).toBe(400);
  });

  it.each([
    ["a missing ticker", [{ shares: 100 }]],
    ["a blank ticker", [{ ticker: "  ", shares: 100 }]],
    ["a non-string ticker", [{ ticker: 123, shares: 100 }]],
    ["zero shares", [{ ticker: "VAS.AX", shares: 0 }]],
    ["negative shares", [{ ticker: "VAS.AX", shares: -5 }]],
    ["string shares", [{ ticker: "VAS.AX", shares: "100" }]],
    ["null shares", [{ ticker: "VAS.AX", shares: null }]],
    ["more shares than the limit", [{ ticker: "VAS.AX", shares: 1_000_000_001 }]],
    ["shares that would overflow", [{ ticker: "VAS.AX", shares: 1e307 }]],
    ["a null position", [null]],
  ])("rejects a position with %s", async (_label, body) => {
    expect((await postPortfolio(body)).status).toBe(400);
  });

  it("rejects more than 100 positions", async () => {
    const portfolio = Array.from({ length: 101 }, () => ({ ticker: "VAS.AX", shares: 1 }));

    expect((await postPortfolio(portfolio)).status).toBe(400);
  });

  it("returns finite weights for the largest portfolio allowed", async () => {
    const { status, body } = await postPortfolio(
      Array.from({ length: 100 }, () => ({ ticker: "VAS.AX", shares: 1_000_000_000 }))
    );
    const single = await postPortfolio(MOCK_PORTFOLIOS.p1);

    expect(status).toBe(200);
    expect(body.top_holdings).toEqual(single.body.top_holdings);
  });

  it("merges duplicate tickers by summing their shares", async () => {
    const merged = await postPortfolio([
      { ticker: "VAS.AX", shares: 200 },
      { ticker: "VAS.AX", shares: 300 },
    ]);
    const single = await postPortfolio(MOCK_PORTFOLIOS.p1); // 500 shares

    expect(merged.status).toBe(200);
    expect(merged.body.top_holdings).toEqual(single.body.top_holdings);
  });

  it("normalises ticker case and whitespace", async () => {
    const { status, body } = await postPortfolio([{ ticker: " vas.ax ", shares: 500 }]);
    const single = await postPortfolio(MOCK_PORTFOLIOS.p1);

    expect(status).toBe(200);
    expect(body.top_holdings).toEqual(single.body.top_holdings);
  });
});


describe("YF & Database Pricing Failures", () => {
  it.each([
    ["no quote at all", []],
    ["a zero price", [{ symbol: "VAS.AX", regularMarketPrice: 0 }]],
  ])("fails when Yahoo returns %s", async (_label, quotes) => {
    quote.mockResolvedValueOnce(quotes);

    const { status, body } = await postPortfolio(MOCK_PORTFOLIOS.p1);

    expect(status).toBe(500);
    expect(body.message).toContain("VAS.AX");
  });

  it("matches quotes to tickers by symbol, not by position", async () => {
    const baseline = await postPortfolio(MOCK_PORTFOLIOS.p2);

    quote.mockImplementationOnce(async (symbols: string[]) =>
      (await mockQuote(symbols)).reverse()
    );
    const reversed = await postPortfolio(MOCK_PORTFOLIOS.p2);

    expect(reversed.body.top_holdings).toEqual(baseline.body.top_holdings);
  });

  it("logs Yahoo errors without returning them", async () => {
    const error = new Error("Yahoo unavailable");
    quote.mockRejectedValueOnce(error);

    const { status, body } = await postPortfolio(MOCK_PORTFOLIOS.p1);

    expect(status).toBe(500);
    expect(body).toEqual({ message: "Something went wrong." });
    expect(console.error).toHaveBeenCalledWith(error);
  });

  it("stops waiting when Yahoo never replies", async () => {
    const signal = AbortSignal.timeout(10);
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(signal);

    quote.mockImplementationOnce((_symbols, _query, { fetchOptions }) =>
      new Promise((_resolve, reject) => {
        fetchOptions.signal.addEventListener("abort", () => reject(fetchOptions.signal.reason));
      })
    );

    const { status, body } = await postPortfolio(MOCK_PORTFOLIOS.p1);

    expect(timeout).toHaveBeenCalledWith(10_000);
    expect(status).toBe(500);
    expect(body).toEqual({ message: "Something went wrong." });
    expect(console.error).toHaveBeenCalledWith(signal.reason);
  });

  it("logs database errors without returning them", async () => {
    const error = new Error("connect ECONNREFUSED db.internal:5432");
    sql.mockRejectedValueOnce(error);

    const { status, body } = await postPortfolio(MOCK_PORTFOLIOS.p1);

    expect(status).toBe(500);
    expect(body).toEqual({ message: "Something went wrong." });
    expect(console.error).toHaveBeenCalledWith(error);
  });

  it("still reports an unsupported ticker when Yahoo throws", async () => {
    quote.mockRejectedValueOnce(new Error("Yahoo unavailable"));

    const { status, body } = await postPortfolio([{ ticker: "FAKE.AX", shares: 1 }]);

    expect(status).toBe(400);
    expect(body.message).toContain("FAKE.AX");
  });

  it("loads weights as numbers", async () => {
    const { holdings } = await loadPortfolio(MOCK_PORTFOLIOS.p1);

    expect(holdings.length).toBeGreaterThan(0);
    expect(holdings.filter((h) => typeof h.weight !== "number")).toEqual([]);
  });
});


describe("Unit tests for POST /api/portfolio", () => {
  // The result should match the ETF's underlying exactly
  it("Portfolio 1", async () => {
    const { status, body } = await postPortfolio(MOCK_PORTFOLIOS.p1);

    expect(status).toBe(200);
    assertTopHoldings(body.top_holdings, [
      {
        holding_ticker: "CBA",
        weight: 10.0,
      },
      {
        holding_ticker: "BHP",
        weight: 8.0,
      },
      {
        holding_ticker: "CSL",
        weight: 6.0,
      },
      {
        holding_ticker: "NAB",
        weight: 5.0,
      },
      {
        holding_ticker: "WBC",
        weight: 4.5,
      },
      {
        holding_ticker: "ANZ",
        weight: 4.0,
      },
      {
        holding_ticker: "WES",
        weight: 3.5,
      },
      {
        holding_ticker: "MQG",
        weight: 3.0,
      },
      {
        holding_ticker: "TLS",
        weight: 2.5,
      },
      {
        holding_ticker: "WOW",
        weight: 2.0,
      },
    ]);
  });

  it("Portfolio 2", async () => {
    const { status, body } = await postPortfolio(MOCK_PORTFOLIOS.p2);

    expect(status).toBe(200);
    assertTopHoldings(body.top_holdings, [
      {
        holding_ticker: "AAPL",
        weight: 4.281553,
      },
      {
        holding_ticker: "MSFT",
        weight: 3.975728,
      },
      {
        holding_ticker: "CBA",
        weight: 3.883495,
      },
      {
        holding_ticker: "NVDA",
        weight: 3.669903,
      },
      {
        holding_ticker: "BHP",
        weight: 3.106796,
      },
      {
        holding_ticker: "CSL",
        weight: 2.330097,
      },
      {
        holding_ticker: "AMZN",
        weight: 2.140777,
      },
      {
        holding_ticker: "NAB",
        weight: 1.941748,
      },
      {
        holding_ticker: "WBC",
        weight: 1.747573,
      },
      {
        holding_ticker: "ANZ",
        weight: 1.553398,
      },
    ]);
  });

  it("Portfolio 3", async () => {
    const { status, body } = await postPortfolio(MOCK_PORTFOLIOS.p3);

    expect(status).toBe(200);
    assertTopHoldings(body.top_holdings, [
      {
        holding_ticker: "AAPL",
        weight: 4.439024,
      },
      {
        holding_ticker: "MSFT",
        weight: 4.121951,
      },
      {
        holding_ticker: "NVDA",
        weight: 3.804878,
      },
      {
        holding_ticker: "CBA",
        weight: 3.658537,
      },
      {
        holding_ticker: "BHP",
        weight: 2.926829,
      },
      {
        holding_ticker: "AMZN",
        weight: 2.219512,
      },
      {
        holding_ticker: "CSL",
        weight: 2.195122,
      },
      {
        holding_ticker: "NAB",
        weight: 1.829268,
      },
      {
        holding_ticker: "WBC",
        weight: 1.646341,
      },
      {
        holding_ticker: "ANZ",
        weight: 1.463415,
      },
    ]);
  });

  it("Portfolio 4", async () => {
    const { status, body } = await postPortfolio(MOCK_PORTFOLIOS.p4);

    expect(status).toBe(200);
    assertTopHoldings(body.top_holdings, [
      {
        holding_ticker: "AAPL",
        weight: 6.264228,
      },
      {
        holding_ticker: "MSFT",
        weight: 5.845528,
      },
      {
        holding_ticker: "NVDA",
        weight: 5.426829,
      },
      {
        holding_ticker: "AMZN",
        weight: 3.333333,
      },
      {
        holding_ticker: "META",
        weight: 2.077236,
      },
      {
        holding_ticker: "AVGO",
        weight: 1.926829,
      },
      {
        holding_ticker: "GOOGL",
        weight: 1.889431,
      },
      {
        holding_ticker: "GOOG",
        weight: 1.695122,
      },
      {
        holding_ticker: "CBA",
        weight: 1.626016,
      },
      {
        holding_ticker: "TSLA",
        weight: 1.524390,
      },
    ]);
  });

  it("returns full holding details and a timestamp", async () => {
    const { body } = await postPortfolio(MOCK_PORTFOLIOS.p1);

    expect(body.top_holdings[0]).toEqual({
      holding_ticker: "CBA",
      holding_name: "Commonwealth Bank of Australia",
      sector: "Financials",
      country: "Australia",
      weight: expect.closeTo(10.0, 3),
    });
    expect(new Date(body.timestamp).toISOString()).toBe(body.timestamp);
  });

  it("Portfolio with unsupported ticker", async () => {
    const portfolio: Position[] = [
      { ticker: "VAS.AX", shares: 100 },
      { ticker: "FAKE.AX", shares: 50 },
    ];

    const { status, body } = await postPortfolio(portfolio);

    expect(status).toBe(400);
    expect(body.message).toContain("FAKE.AX");
  });
});
