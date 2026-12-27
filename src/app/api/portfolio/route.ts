import { NextResponse } from "next/server";
import { ApiError, groupBy, loadPortfolio, parse, getContributions, getTopHoldings } from "@/lib";

// Returns different groupings of underlying holdings in a portfolio
export async function POST(request: Request) {
  try {
    const input = await request.json().catch(() => {
      throw new ApiError("Request body must be valid JSON.", 400);
    });

    const contributions = getContributions(await loadPortfolio(parse(input)));

    return NextResponse.json({
      top_holdings: getTopHoldings(contributions),
      sectors: groupBy(contributions, "sector"),
      countries: groupBy(contributions, "country"),
      currencies: groupBy(contributions, "currency"),
      timestamp: new Date().toISOString(),
    });

  } catch (error) {
    if (error instanceof ApiError) {
      return NextResponse.json({ message: error.message }, { status: error.status });
    }

    // Database and Yahoo errors can expose internal details, so only log them
    console.error(error);
    return NextResponse.json({ message: "Something went wrong." }, { status: 500 });
  }
}
