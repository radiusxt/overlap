// Synthetic ETF holdings and pricing to mock postgres and yahoo finance.

import type { Row } from "@/types";

type MockHolding = Omit<Row, "etf_ticker" | "currency" | "timestamp">;

const SP500: MockHolding[] = [
  {
    holding_ticker: "AAPL",
    holding_name: "Apple Inc",
    sector: "Information Technology",
    country: "United States",
    weight: 7.0
  },
  {
    holding_ticker: "MSFT",
    holding_name: "Microsoft Corp",
    sector: "Information Technology",
    country: "United States",
    weight: 6.5
  },
  {
    holding_ticker: "NVDA",
    holding_name: "NVIDIA Corp",
    sector: "Information Technology",
    country: "United States",
    weight: 6.0
  },
  {
    holding_ticker: "AMZN",
    holding_name: "Amazon.com Inc",
    sector: "Consumer Discretionary",
    country: "United States",
    weight: 3.5
  },
  {
    holding_ticker: "GOOGL",
    holding_name: "Alphabet Inc Class A",
    sector: "Communication Services",
    country: "United States",
    weight: 2.0
  },
  {
    holding_ticker: "META",
    holding_name: "Meta Platforms Inc",
    sector: "Communication Services",
    country: "United States",
    weight: 2.0
  },
  {
    holding_ticker: "GOOG",
    holding_name: "Alphabet Inc Class C",
    sector: "Communication Services",
    country: "United States",
    weight: 1.8
  },
  {
    holding_ticker: "AVGO",
    holding_name: "Broadcom Inc",
    sector: "Information Technology",
    country: "United States",
    weight: 1.5
  },
  {
    holding_ticker: "TSLA",
    holding_name: "Tesla Inc",
    sector: "Consumer Discretionary",
    country: "United States",
    weight: 1.5
  },
  {
    holding_ticker: "BRK.B",
    holding_name: "Berkshire Hathaway Inc Class B",
    sector: "Financials",
    country: "United States",
    weight: 1.2
  },
  {
    holding_ticker: "AMD",
    holding_name: "Advanced Micro Devices Inc",
    sector: "Information Technology",
    country: "United States",
    weight: 1.0
  },
  {
    holding_ticker: "JNJ",
    holding_name: "Johnson & Johnson",
    sector: "Health Care",
    country: "United States",
    weight: 0.9
  },
  {
    holding_ticker: "XOM",
    holding_name: "Exxon Mobil Corp",
    sector: "Energy",
    country: "United States",
    weight: 0.85
  },
  {
    holding_ticker: "UNH",
    holding_name: "UnitedHealth Group Inc",
    sector: "Health Care",
    country: "United States",
    weight: 0.8
  },
  {
    holding_ticker: "HD",
    holding_name: "Home Depot Inc",
    sector: "Consumer Discretionary",
    country: "United States",
    weight: 0.75
  }
];

const NASDAQ100: MockHolding[] = [
  {
    holding_ticker: "AAPL",
    holding_name: "Apple Inc",
    sector: "Information Technology",
    country: "United States",
    weight: 8.5
  },
  {
    holding_ticker: "MSFT",
    holding_name: "Microsoft Corp",
    sector: "Information Technology",
    country: "United States",
    weight: 8.0
  },
  {
    holding_ticker: "NVDA",
    holding_name: "NVIDIA Corp",
    sector: "Information Technology",
    country: "United States",
    weight: 7.5
  },
  {
    holding_ticker: "AMZN",
    holding_name: "Amazon.com Inc",
    sector: "Consumer Discretionary",
    country: "United States",
    weight: 5.0
  },
  {
    holding_ticker: "AVGO",
    holding_name: "Broadcom Inc",
    sector: "Information Technology",
    country: "United States",
    weight: 4.0
  },
  {
    holding_ticker: "META",
    holding_name: "Meta Platforms Inc",
    sector: "Communication Services",
    country: "United States",
    weight: 3.5
  },
  {
    holding_ticker: "GOOGL",
    holding_name: "Alphabet Inc Class A",
    sector: "Communication Services",
    country: "United States",
    weight: 2.8
  },
  {
    holding_ticker: "GOOG",
    holding_name: "Alphabet Inc Class C",
    sector: "Communication Services",
    country: "United States",
    weight: 2.5
  },
  {
    holding_ticker: "TSLA",
    holding_name: "Tesla Inc",
    sector: "Consumer Discretionary",
    country: "United States",
    weight: 2.5
  },
  {
    holding_ticker: "COST",
    holding_name: "Costco Wholesale Corp",
    sector: "Consumer Staples",
    country: "United States",
    weight: 2.0
  },
  {
    holding_ticker: "AMD",
    holding_name: "Advanced Micro Devices Inc",
    sector: "Information Technology",
    country: "United States",
    weight: 1.8
  },
  {
    holding_ticker: "ADBE",
    holding_name: "Adobe Inc",
    sector: "Information Technology",
    country: "United States",
    weight: 1.6
  },
  {
    holding_ticker: "NFLX",
    holding_name: "Netflix Inc",
    sector: "Communication Services",
    country: "United States",
    weight: 1.5
  },
  {
    holding_ticker: "CSCO",
    holding_name: "Cisco Systems Inc",
    sector: "Information Technology",
    country: "United States",
    weight: 1.3
  },
  {
    holding_ticker: "INTC",
    holding_name: "Intel Corp",
    sector: "Information Technology",
    country: "United States",
    weight: 1.2
  }
];

const ASX300: MockHolding[] = [
  {
    holding_ticker: "CBA",
    holding_name: "Commonwealth Bank of Australia",
    sector: "Financials",
    country: "Australia",
    weight: 10.0
  },
  {
    holding_ticker: "BHP",
    holding_name: "BHP Group",
    sector: "Materials",
    country: "Australia",
    weight: 8.0
  },
  {
    holding_ticker: "CSL",
    holding_name: "CSL Limited",
    sector: "Health Care",
    country: "Australia",
    weight: 6.0
  },
  {
    holding_ticker: "NAB",
    holding_name: "National Australia Bank",
    sector: "Financials",
    country: "Australia",
    weight: 5.0
  },
  {
    holding_ticker: "WBC",
    holding_name: "Westpac Banking Corp",
    sector: "Financials",
    country: "Australia",
    weight: 4.5
  },
  {
    holding_ticker: "ANZ",
    holding_name: "ANZ Group Holdings",
    sector: "Financials",
    country: "Australia",
    weight: 4.0
  },
  {
    holding_ticker: "WES",
    holding_name: "Wesfarmers",
    sector: "Consumer Discretionary",
    country: "Australia",
    weight: 3.5
  },
  {
    holding_ticker: "MQG",
    holding_name: "Macquarie Group",
    sector: "Financials",
    country: "Australia",
    weight: 3.0
  },
  {
    holding_ticker: "TLS",
    holding_name: "Telstra Group",
    sector: "Communication Services",
    country: "Australia",
    weight: 2.5
  },
  {
    holding_ticker: "WOW",
    holding_name: "Woolworths Group",
    sector: "Consumer Staples",
    country: "Australia",
    weight: 2.0
  },
  {
    holding_ticker: "RIO",
    holding_name: "Rio Tinto Ltd",
    sector: "Materials",
    country: "Australia",
    weight: 1.8
  },
  {
    holding_ticker: "WDS",
    holding_name: "Woodside Energy Group",
    sector: "Energy",
    country: "Australia",
    weight: 1.6
  },
  {
    holding_ticker: "GMG",
    holding_name: "Goodman Group",
    sector: "Real Estate",
    country: "Australia",
    weight: 1.5
  },
  {
    holding_ticker: "COL",
    holding_name: "Coles Group",
    sector: "Consumer Staples",
    country: "Australia",
    weight: 1.4
  },
  {
    holding_ticker: "FMG",
    holding_name: "Fortescue Ltd",
    sector: "Materials",
    country: "Australia",
    weight: 1.3
  }
];


// Adds the fields that are the same for every holding in an ETF
function toRows(
  etf_ticker: string,
  currency: string,
  timestamp: string,
  holdings: MockHolding[],
): Row[] {
  return holdings.map((h) => ({
    ...h, etf_ticker, currency, timestamp: new Date(timestamp)
  }));
}

export const MOCK_HOLDINGS: Row[] = [
  ...toRows("IHVV.AX", "AUD", "2026-01-10T22:00:00.000Z", SP500),
  ...toRows("IVV.AX", "USD", "2026-01-10T22:01:00.000Z", SP500),
  ...toRows("NDQ.AX", "USD", "2026-01-07T22:02:00.000Z", NASDAQ100),
  ...toRows("VAS.AX", "AUD", "2026-01-10T22:03:00.000Z", ASX300),
];

export const MOCK_PRICES: Record<string, number> = {
  "IHVV.AX": 65,
  "IVV.AX": 70,
  "NDQ.AX": 60,
  "VAS.AX": 100,
};

export async function mockQuote(symbols: string[]) {
  return symbols.filter((symbol) => symbol in MOCK_PRICES)
    .map((symbol) => ({ symbol, regularMarketPrice: MOCK_PRICES[symbol] }));
}
