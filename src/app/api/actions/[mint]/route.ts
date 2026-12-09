import { NextRequest, NextResponse } from 'next/server';
import { resolveAndFetchTokenIntel } from '@/lib/coingecko';

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept-Encoding',
};

export async function OPTIONS() {
  return NextResponse.json({}, { headers: CORS_HEADERS });
}

export async function GET(
  req: NextRequest,
  { params }: { params: { mint: string } },
) {
  try {
    const intel = await resolveAndFetchTokenIntel(params.mint);
    const base = new URL(req.url).origin;
    return NextResponse.json(
      {
        title: `Solana AI War Room: ${intel.symbol}`,
        icon: `${base}/favicon.ico`,
        description: `Execute AI War Room consensus trade for ${intel.symbol} ($${intel.priceUsd.toFixed(4)} • Best DEX: ${intel.bestVenue} • ${intel.momentumSignal}). Powered by CoinGecko & Gemini.`,
        label: `Buy ${intel.symbol} (0.05 SOL)`,
        links: {
          actions: [
            {
              label: `Buy ${intel.symbol} (0.05 SOL)`,
              href: `${base}/api/actions/${intel.mint}?amount=0.05`,
            },
            {
              label: `Buy ${intel.symbol} (0.1 SOL)`,
              href: `${base}/api/actions/${intel.mint}?amount=0.1`,
            },
          ],
        },
      },
      { headers: CORS_HEADERS },
    );
  } catch (error) {
    return NextResponse.json(
      { message: (error as Error).message },
      { status: 400, headers: CORS_HEADERS },
    );
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: { mint: string } },
) {
  try {
    const body = await req.json();
    const account = String(body?.account || '').trim();
    if (!account) {
      return NextResponse.json({ message: 'Missing account' }, { status: 400, headers: CORS_HEADERS });
    }
    const solAmt = Math.min(1, Math.max(0.01, Number(req.nextUrl.searchParams.get('amount') || '0.05')));
    const lamports = Math.round(solAmt * 1e9);

    const quoteRes = await fetch(
      `https://lite-api.jup.ag/swap/v1/quote?inputMint=${SOL_MINT}&outputMint=${encodeURIComponent(params.mint)}&amount=${lamports}&slippageBps=50`,
    );
    const quote = await quoteRes.json();
    if (!quote?.outAmount) {
      throw new Error('No Jupiter route available');
    }

    const swapRes = await fetch('https://lite-api.jup.ag/swap/v1/swap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        quoteResponse: quote,
        userPublicKey: account,
        wrapAndUnwrapSol: true,
        dynamicComputeUnitLimit: true,
      }),
    });
    const swapJson = await swapRes.json();
    if (!swapJson?.swapTransaction) {
      throw new Error('Failed to build Blink swap transaction');
    }

    return NextResponse.json(
      {
        transaction: swapJson.swapTransaction,
        message: `Solana AI War Room consensus swap (${solAmt} SOL) ready!`,
      },
      { headers: CORS_HEADERS },
    );
  } catch (error) {
    return NextResponse.json(
      { message: (error as Error).message },
      { status: 400, headers: CORS_HEADERS },
    );
  }
}
