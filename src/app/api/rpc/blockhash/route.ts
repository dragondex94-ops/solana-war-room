import { NextResponse } from 'next/server';

const RPC_ENDPOINTS = [
  process.env.SOLANA_RPC_URL,
  'https://api.mainnet-beta.solana.com',
  'https://solana-rpc.publicnode.com',
].filter(Boolean) as string[];

export async function GET() {
  for (const rpc of RPC_ENDPOINTS) {
    try {
      const res = await fetch(rpc, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'getLatestBlockhash',
          params: [{ commitment: 'finalized' }],
        }),
        cache: 'no-store',
      });
      if (!res.ok) continue;
      const json = await res.json();
      const value = json?.result?.value;
      if (value?.blockhash) {
        return NextResponse.json({
          ok: true,
          blockhash: value.blockhash,
          lastValidBlockHeight: value.lastValidBlockHeight,
        });
      }
    } catch {
      // try next RPC
    }
  }

  return NextResponse.json({ ok: false, error: 'Failed to fetch blockhash' }, { status: 502 });
}
