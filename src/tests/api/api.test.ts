/**
 * Unit tests for lib/api.ts
 *
 * This tests on whether the math behind the logic is correct on producing exact outputs.
 */

import { describe, expect, it } from "vitest";
import { getContributions, getTopHoldings, groupBy } from "@/lib/api";

const row = (holding_ticker: string, weight: number, etf_ticker = "A") => ({
  etf_ticker, holding_ticker, holding_name: holding_ticker,
  sector: "S", country: "C", currency: "AUD", weight,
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
      holdings: [row("X", 50, "A"), row("Y", 50, "B")],
    });

    expect(result.map(r => r.weight)).toEqual([12.5, 37.5]);
  });

  it("throws when a position has no price", () => {
    expect(() => getContributions({
      portfolio: [{ ticker: "A", shares: 1 }], prices: new Map(), holdings: [row("X", 5)]
    })).toThrow("No price for A");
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
    const result = getTopHoldings([row("X", 3, "A"), row("X", 4, "B")]);
    expect(result).toHaveLength(1);
    expect(result[0].weight).toBe(7);
  });

  it("returns an empty list for no rows", () => {
    expect(getTopHoldings([])).toEqual([]);
  });

  it("keeps different companies that share a ticker separate", () => {
    const result = getTopHoldings([
      { ...row("SAN", 0.43), holding_name: "BANCO SANTANDER", sector: "Financials", country: "Spain" },
      { ...row("SAN", 0.3), holding_name: "SANOFI SA", sector: "Health Care", country: "France" },
    ]);

    expect(result.map(h => h.holding_name)).toEqual(["BANCO SANTANDER", "SANOFI SA"]);
  });

  it("merges the same company when funds disagree on its country", () => {
    const result = getTopHoldings([
      { ...row("RMD", 3, "A"), country: "Australia" },
      { ...row("RMD", 4, "B"), country: "United States" },
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].weight).toBe(7);
  });

  it.each([
    ["the largest contribution", 4, "RESMED INC", "United States"],
    ["the first ETF by ticker when weights are equal", 3, "RESMED CDI", "Australia"],
  ])("takes the name and country from %s, whatever order the rows arrive in", (
    _label, weight, holding_name, country
  ) => {
    const rows = [
      { ...row("RMD", 3, "A"), holding_name: "RESMED CDI", country: "Australia" },
      { ...row("RMD", weight, "B"), holding_name: "RESMED INC", country: "United States" },
    ];
    const expected = [
      { holding_ticker: "RMD", holding_name, sector: "S", country, weight: 3 + weight }
    ];

    expect(getTopHoldings(rows)).toEqual(expected);
    expect(getTopHoldings([...rows].reverse())).toEqual(expected);
  });

  it("orders equal weights by ticker then sector, whatever order the rows arrive in", () => {
    const rows = [{ ...row("X", 1), sector: "B" }, { ...row("X", 1), sector: "A" }, row("W", 1)];
    const expected = [["W", "S"], ["X", "A"], ["X", "B"]];

    expect(getTopHoldings(rows).map(h => [h.holding_ticker, h.sector])).toEqual(expected);
    expect(getTopHoldings([...rows].reverse()).map(h => [h.holding_ticker, h.sector])).toEqual(expected);
  });
});


describe("groupBy", () => {
  it("sums weights and orders by largest first", () => {
    const rows = [
      { ...row("X", 1), sector: "A" },
      { ...row("Y", 5), sector: "B" },
      { ...row("Z", 3), sector: "A" },
    ];

    expect(groupBy(rows, "sector")).toEqual([{ name: "B", weight: 5 }, { name: "A", weight: 4 }]);
  });

  it("orders equal weights by name, whatever order the rows arrive in", () => {
    const rows = [{ ...row("X", 1), sector: "B" }, { ...row("Y", 1), sector: "A" }];

    expect(groupBy(rows, "sector").map(g => g.name)).toEqual(["A", "B"]);
    expect(groupBy([...rows].reverse(), "sector").map(g => g.name)).toEqual(["A", "B"]);
  });
});
