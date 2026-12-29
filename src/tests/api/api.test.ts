/**
 * Unit tests for lib/api.ts
 *
 * This tests on whether the math behind the logic is correct on producing exact outputs.
 */

import { describe, expect, it } from "vitest";
import { getContributions, getTimestamp, getTopHoldings, groupBy } from "@/lib/api";
import type { Row } from "@/types";


// A holding with placeholder details, so each test only sets the fields it cares about
const row = (holding_ticker: string, weight: number, details: Partial<Row> = {}): Row => ({
  etf_ticker: "A", holding_ticker, holding_name: holding_ticker,
  sector: "S", country: "C", currency: "AUD", weight, timestamp: new Date(0), ...details,
});


/* Test Suite */

describe("getContributions", () => {
  it("returns nothing when the portfolio has no value", () => {
    expect(getContributions({
      portfolio: [], prices: new Map(), holdings: [row("X", 5)]
    })).toEqual([]);
  });

  it("rescales each row to its ETF's share of portfolio value", () => {
    const result = getContributions({
      portfolio: [{ ticker: "A", shares: 1 }, { ticker: "B", shares: 3 }],
      prices: new Map([["A", 10], ["B", 10]]),
      holdings: [row("X", 50), row("Y", 50, { etf_ticker: "B" })],
    });

    expect(result.map(r => r.weight)).toEqual([12.5, 37.5]);
  });

  it("throws when a position has no price", () => {
    expect(() => getContributions({
      portfolio: [{ ticker: "A", shares: 1 }], prices: new Map(), holdings: [row("X", 5)]
    })).toThrow("No price for A");
  });
});


describe("getTimestamp", () => {
  it("returns the oldest sync time, whatever order the rows arrive in", () => {
    const [oldest, middle, newest] = ["2026-01-01", "2026-01-02", "2026-01-03"].map(day =>
      row("X", 1, { timestamp: new Date(day) })
    );

    expect(getTimestamp([middle, oldest, newest])).toEqual(oldest.timestamp);
    expect(getTimestamp([newest, oldest, middle])).toEqual(oldest.timestamp);
  });
});


describe("getTopHoldings", () => {
  const rows = [row("Z", 3), row("X", 5), row("Y", 4)];

  it("respects n", () => {
    expect(getTopHoldings(rows, 2).map(h => h.holding_ticker)).toEqual(["X", "Y"]);
  });

  it("returns everything when n exceeds the number of holdings", () => {
    expect(getTopHoldings(rows, 10)).toHaveLength(3);
  });

  it("sums the same holding across ETFs", () => {
    const result = getTopHoldings([row("X", 3), row("X", 4, { etf_ticker: "B" })]);
    expect(result).toHaveLength(1);
    expect(result[0].weight).toBe(7);
  });

  it("splits a holding's weight by ETF, largest first", () => {
    const [holding] = getTopHoldings([
      row("X", 3), row("X", 4, { etf_ticker: "B" }), row("Y", 5, { etf_ticker: "C" }),
      row("X", 2, { holding_name: "X CDI" }),
    ]);

    // A lists X twice, so its rows are combined. C doesn't hold X.
    expect(holding.weight).toBe(9);
    expect(holding.sources).toEqual([{ name: "A", weight: 5 }, { name: "B", weight: 4 }]);
  });

  it("returns an empty list for no rows", () => {
    expect(getTopHoldings([])).toEqual([]);
  });

  it("keeps different companies that share a ticker separate", () => {
    const result = getTopHoldings([
      row("SAN", 0.43, { holding_name: "BANCO SANTANDER", sector: "Financials" }),
      row("SAN", 0.3, { holding_name: "SANOFI SA", sector: "Health Care" }),
    ]);

    expect(result.map(h => h.holding_name)).toEqual(["BANCO SANTANDER", "SANOFI SA"]);
    expect(result.map(h => h.sources)).toEqual([
      [{ name: "A", weight: 0.43 }], [{ name: "A", weight: 0.3 }]
    ]);
  });

  // The first row of each pair should set the name and country
  const CDI = { holding_name: "RESMED CDI", country: "Australia" };
  const INC = { holding_name: "RESMED INC", country: "United States" };

  it.each([
    ["the largest contribution",
      row("RMD", 4, { etf_ticker: "B", ...INC }), row("RMD", 3, { etf_ticker: "A", ...CDI })],
    ["the first ETF when weights are equal",
      row("RMD", 3, { etf_ticker: "A", ...INC }), row("RMD", 3, { etf_ticker: "B", ...CDI })],
    ["the first name when one ETF lists it twice",
      row("RMD", 3, CDI), row("RMD", 3, INC)],
  ])("merges a company labelled differently, using %s", (_label, first, second) => {
    const expected = [expect.objectContaining({
      holding_ticker: "RMD",
      holding_name: first.holding_name,
      sector: "S",
      country: first.country,
      weight: first.weight + second.weight,
    })];

    expect(getTopHoldings([first, second])).toEqual(expected);
    expect(getTopHoldings([second, first])).toEqual(expected);
  });

  it("orders equal weights by ticker then sector, whatever order the rows arrive in", () => {
    const rows = [row("X", 1, { sector: "B" }), row("X", 1, { sector: "A" }), row("W", 1)];
    const expected = [["W", "S"], ["X", "A"], ["X", "B"]];

    for (const order of [rows, [...rows].reverse()]) {
      expect(getTopHoldings(order).map(h => [h.holding_ticker, h.sector])).toEqual(expected);
    }
  });
});


describe("groupBy", () => {
  it("sums weights and orders by largest first", () => {
    const rows = [
      row("X", 1, { sector: "A" }),
      row("Y", 5, { sector: "B" }),
      row("Z", 3, { sector: "A" }),
    ];

    expect(groupBy(rows, "sector")).toEqual([{ name: "B", weight: 5 }, { name: "A", weight: 4 }]);
  });

  it("orders equal weights by name, whatever order the rows arrive in", () => {
    const rows = [row("X", 1, { sector: "B" }), row("Y", 1, { sector: "A" })];

    expect(groupBy(rows, "sector").map(g => g.name)).toEqual(["A", "B"]);
    expect(groupBy([...rows].reverse(), "sector").map(g => g.name)).toEqual(["A", "B"]);
  });
});
