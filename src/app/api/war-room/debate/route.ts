import { NextRequest, NextResponse } from 'next/server';
import { resolveAndFetchTokenIntel } from '@/lib/coingecko';
import { runWarRoomDebate } from '@/lib/gemini';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const query = String(body?.query || 'JUP').trim();
    const intel = await resolveAndFetchTokenIntel(query);
    const debate = await runWarRoomDebate(intel, query);

    return NextResponse.json({
      ok: true,
      intel,
      debate,
      attribution: 'Powered by CoinGecko & Gemini',
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: (error as Error).message || 'Debate failed' },
      { status: 400 },
    );
  }
}

export async function GET(req: NextRequest) {
  try {
    const query = req.nextUrl.searchParams.get('q') || 'JUP';
    const intel = await resolveAndFetchTokenIntel(query);
    const debate = await runWarRoomDebate(intel, query);

    return NextResponse.json({
      ok: true,
      intel,
      debate,
      attribution: 'Powered by CoinGecko & Gemini',
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: (error as Error).message || 'Debate failed' },
      { status: 400 },
    );
  }
}
