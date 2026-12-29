/**
 * Unit tests for api/portfolio/route.ts
 *
 * This tests on whether the math behind the logic is correct on producing exact outputs.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/portfolio/route";
import { loadPortfolio } from "@/lib";
import { MOCK_HOLDINGS, MOCK_PORTFOLIOS, mockQuote } from "@/tests/fixtures";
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


type ExpectedHolding = [holding_ticker: string, weight: number];


/* API Requests */

async function postPortfolio(portfolio: Json | Position[]) {
  const response = await POST(new Request("http://localhost/api/portfolio", {
    method: "POST",
    body: JSON.stringify(portfolio),
  }));
  return { status: response.status, body: await response.json() };
}


/* Assertions */

function assertTopHoldings(actual: Holding[], expected: ExpectedHolding[]) {
  expect(actual).toEqual(expected.map(([holding_ticker, weight]) =>
    expect.objectContaining({ holding_ticker, weight: expect.closeTo(weight, 3) })
  ));
}


/* Test Suite */

beforeEach(() => {
  quote.mockReset();
  quote.mockImplementation(mockQuote);
  vi.spyOn(console, "error").mockReset().mockImplementation(() => {});
});


describe("Data Loading", () => {
  it("loads weights as numbers", async () => {
    const { holdings } = await loadPortfolio(MOCK_PORTFOLIOS.p1);

    expect(holdings.length).toBeGreaterThan(0);
    expect(holdings.filter((h) => typeof h.weight !== "number")).toEqual([]);
  });

  it("matches quotes to tickers by symbol, not by position", async () => {
    const baseline = await postPortfolio(MOCK_PORTFOLIOS.p2);

    quote.mockImplementationOnce(async (symbols: string[]) =>
      (await mockQuote(symbols)).reverse()
    );
    const reversed = await postPortfolio(MOCK_PORTFOLIOS.p2);

    expect(reversed.body.top_holdings).toEqual(baseline.body.top_holdings);
  });
});


describe("Grouping", () => {
  it("groups country exposure, unaffected by hedging", async () => {
    const { body } = await postPortfolio(MOCK_PORTFOLIOS.p3);

    expect(body.countries).toEqual([
      { name: "United States", weight: expect.closeTo(23.6537, 3) },
      { name: "Australia", weight: expect.closeTo(20.5244, 3) },
    ]);
  });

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
  ])("rejects a position with %s", async (_label, portfolio) => {
    const { status, body } = await postPortfolio(portfolio);

    expect(status).toBe(400);
    expect(body.message).toContain("Invalid position");
  });

  it("accepts fractional shares", async () => {
    // Same proportions as the IVV + VAS portfolio, so the exposure should match it
    const { status, body } = await postPortfolio([
      { ticker: "IVV.AX", shares: 4.5 },
      { ticker: "VAS.AX", shares: 2 },
    ]);

    expect(status).toBe(200);
    expect(body.currencies).toEqual([
      { name: "USD", weight: expect.closeTo(22.8146, 3) },
      { name: "AUD", weight: expect.closeTo(21.7864, 3) },
    ]);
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
      { ticker: "IVV.AX", shares: 200 },
      { ticker: "VAS.AX", shares: 200 },
      { ticker: "IVV.AX", shares: 250 },
    ]);
    const single = await postPortfolio(MOCK_PORTFOLIOS.p2); // 450 IVV and 200 VAS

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
    ["no quotes", []],
    ["zero prices", MOCK_PORTFOLIOS.p2.map((p) => ({ symbol: p.ticker, regularMarketPrice: 0 }))],
  ])("fails when Yahoo returns %s", async (_label, quotes) => {
    quote.mockResolvedValueOnce(quotes);

    const { status, body } = await postPortfolio(MOCK_PORTFOLIOS.p2);

    expect(status).toBe(500);
    expect(body.message).toBe("No pricing data available for: IVV.AX, VAS.AX");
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
});


describe("Unit tests for POST /api/portfolio", () => {
  // The result should match the ETF's underlying exactly
  it("VAS only", async () => {
    const { status, body } = await postPortfolio(MOCK_PORTFOLIOS.p1);

    expect(status).toBe(200);
    assertTopHoldings(body.top_holdings, [
      ["CBA", 10.0],
      ["BHP", 8.0],
      ["CSL", 6.0],
      ["NAB", 5.0],
      ["WBC", 4.5],
      ["ANZ", 4.0],
      ["WES", 3.5],
      ["MQG", 3.0],
      ["TLS", 2.5],
      ["WOW", 2.0],
    ]);
  });

  it("IVV + VAS", async () => {
    const { status, body } = await postPortfolio(MOCK_PORTFOLIOS.p2);

    expect(status).toBe(200);
    assertTopHoldings(body.top_holdings, [
      ["AAPL", 4.281553],
      ["MSFT", 3.975728],
      ["CBA", 3.883495],
      ["NVDA", 3.669903],
      ["BHP", 3.106796],
      ["CSL", 2.330097],
      ["AMZN", 2.140777],
      ["NAB", 1.941748],
      ["WBC", 1.747573],
      ["ANZ", 1.553398],
    ]);
  });

  it("IHVV + VAS", async () => {
    const { status, body } = await postPortfolio(MOCK_PORTFOLIOS.p3);

    expect(status).toBe(200);
    assertTopHoldings(body.top_holdings, [
      ["AAPL", 4.439024],
      ["MSFT", 4.121951],
      ["NVDA", 3.804878],
      ["CBA", 3.658537],
      ["BHP", 2.926829],
      ["AMZN", 2.219512],
      ["CSL", 2.195122],
      ["NAB", 1.829268],
      ["WBC", 1.646341],
      ["ANZ", 1.463415],
    ]);
  });

  it("IVV + NDQ + VAS", async () => {
    const { status, body } = await postPortfolio(MOCK_PORTFOLIOS.p4);

    expect(status).toBe(200);
    assertTopHoldings(body.top_holdings, [
      ["AAPL", 6.264228],
      ["MSFT", 5.845528],
      ["NVDA", 5.426829],
      ["AMZN", 3.333333],
      ["META", 2.077236],
      ["AVGO", 1.926829],
      ["GOOGL", 1.889431],
      ["GOOG", 1.695122],
      ["CBA", 1.626016],
      ["TSLA", 1.524390],
    ]);
  });

  it("returns full holding details", async () => {
    const { body } = await postPortfolio(MOCK_PORTFOLIOS.p1);

    expect(body.top_holdings[0]).toEqual({
      holding_ticker: "CBA",
      holding_name: "Commonwealth Bank of Australia",
      sector: "Financials",
      country: "Australia",
      weight: expect.closeTo(10.0, 3),
      sources: [{ name: "VAS.AX", weight: expect.closeTo(10.0, 3) }],
    });
  });

  it("shows how much each ETF contributes to a holding", async () => {
    const { body } = await postPortfolio(MOCK_PORTFOLIOS.p4);

    // IVV is 35,000 / 61,500 of the portfolio at 7% AAPL, and NDQ is 16,500 / 61,500 at 8.5%
    expect(body.top_holdings[0]).toMatchObject({
      holding_ticker: "AAPL",
      sources: [
        { name: "IVV.AX", weight: expect.closeTo(3.983740, 3) },
        { name: "NDQ.AX", weight: expect.closeTo(2.280488, 3) },
      ],
    });
  });

  it("returns the sync time of the portfolio's oldest ETF", async () => {
    const withNdq = await postPortfolio(MOCK_PORTFOLIOS.p4);
    const withoutNdq = await postPortfolio(MOCK_PORTFOLIOS.p2);

    expect(withNdq.body.timestamp).toBe("2026-01-07T22:02:00.000Z");
    expect(withoutNdq.body.timestamp).toBe("2026-01-10T22:01:00.000Z");
  });

  it("lists every unsupported ticker", async () => {
    const portfolio: Position[] = [
      { ticker: "VAS.AX", shares: 100 },
      { ticker: "FAKE.AX", shares: 50 },
      { ticker: "NOPE.AX", shares: 50 },
    ];

    const { status, body } = await postPortfolio(portfolio);

    expect(status).toBe(400);
    expect(body.message).toBe("Unsupported ETFs: FAKE.AX, NOPE.AX");
  });
});
