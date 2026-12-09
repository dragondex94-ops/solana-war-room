import { NextRequest, NextResponse } from 'next/server';

const RPC_ENDPOINTS = [
  process.env.SOLANA_RPC_URL,
  'https://api.mainnet-beta.solana.com',
  'https://solana-rpc.publicnode.com',
].filter(Boolean) as string[];

export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get('address')?.trim() || '';
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
    return NextResponse.json({ ok: false, error: 'Invalid Solana address' }, { status: 400 });
  }

  for (const rpc of RPC_ENDPOINTS) {
    try {
      const res = await fetch(rpc, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'getBalance',
          params: [address, { commitment: 'confirmed' }],
        }),
        cache: 'no-store',
      });
      if (!res.ok) continue;
      const json = await res.json();
      const lamports = json?.result?.value;
      if (typeof lamports === 'number') {
        return NextResponse.json({ ok: true, lamports, sol: lamports / 1e9 });
      }
    } catch {
      // try next RPC
    }
  }

  return NextResponse.json({ ok: false, error: 'RPC balance lookup failed' }, { status: 502 });
}
