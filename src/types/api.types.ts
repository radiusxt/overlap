/*
 * Type Declarations
 */

export interface Group {
  name: string;
  weight: number;
}

export interface Holding {
  holding_ticker: string;
  holding_name: string;
  sector: string;
  country: string;
  weight: number;
  sources: Group[];
}

// Any value that JSON.parse can return for request bodies that haven't been validated
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json | undefined };

export interface PortfolioProps {
  portfolio: Position[],
  prices: Map<string, number>,
  holdings: Row[],
}

export interface Position {
  ticker: string;
  shares: number;
}

export interface Row {
  etf_ticker: string;
  holding_ticker: string;
  holding_name: string;
  sector: string;
  country: string;
  currency: string;
  weight: number;
  timestamp: Date;
}
