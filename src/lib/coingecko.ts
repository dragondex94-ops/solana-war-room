export interface TokenIntel {
  symbol: string;
  name: string;
  mint: string;
  decimals: number;
  priceUsd: number;
  change24hPct: number;
  volume24hUsd: number;
  liquidityUsd: number;
  buys1h: number;
  sells1h: number;
  buySellRatio1h: number;
  spreadBps: number;
  bestVenue: string;
  topPoolAddress: string;
  momentumSignal: 'BULLISH MOMENTUM' | 'BEARISH PRESSURE' | 'MEAN REVERSION';
  rangeVolatilityPct: number;
}

const KNOWN_TOKENS: Record<string, { symbol: string; name: string; mint: string; decimals: number }> = {
  JUP: { symbol: 'JUP', name: 'Jupiter', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', decimals: 6 },
  SKR: { symbol: 'SKR', name: 'Seeker', mint: 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3', decimals: 6 },
  WIF: { symbol: 'WIF', name: 'dogwifhat', mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', decimals: 6 },
  BONK: { symbol: 'BONK', name: 'Bonk', mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', decimals: 5 },
  PYTH: { symbol: 'PYTH', name: 'Pyth Network', mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', decimals: 6 },
  RAY: { symbol: 'RAY', name: 'Raydium', mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', decimals: 6 },
  JTO: { symbol: 'JTO', name: 'Jito', mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', decimals: 9 },
};

export function isSolanaAddress(value: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value.trim());
}

function getBaseConfig() {
  const apiKey = process.env.COINGECKO_API_KEY || '';
  const tier = (process.env.COINGECKO_TIER || 'pro').toLowerCase();
  const isPro = tier === 'pro' || tier === 'analyst';
  const baseUrl = isPro
    ? 'https://pro-api.coingecko.com/api/v3'
    : 'https://api.coingecko.com/api/v3';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey) {
    headers[isPro ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'] = apiKey;
  }
  return { baseUrl, headers };
}

export async function cgFetch(path: string, revalidate = 25) {
  const { baseUrl, headers } = getBaseConfig();
  const res = await fetch(`${baseUrl}${path}`, {
    headers,
    next: { revalidate },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`CoinGecko API ${res.status}: ${text.slice(0, 120)}`);
  }
  return res.json();
}

export async function resolveAndFetchTokenIntel(rawInput: string): Promise<TokenIntel> {
  const trimmed = rawInput.trim();
  const upperWords = trimmed.toUpperCase().split(/[\s,]+/);

  let mint = '';
  let fallbackSym = 'TOKEN';
  let fallbackName = 'Solana Token';
  let fallbackDec = 6;

  // 1. Check direct Solana CA in input
  const addrMatch = trimmed.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/);
  if (addrMatch && isSolanaAddress(addrMatch[0])) {
    mint = addrMatch[0];
  } else {
    // 2. Check known tickers in input
    const knownHit = upperWords.find((w) => KNOWN_TOKENS[w]);
    if (knownHit) {
      const k = KNOWN_TOKENS[knownHit];
      mint = k.mint;
      fallbackSym = k.symbol;
      fallbackName = k.name;
      fallbackDec = k.decimals;
    } else {
      // 3. Search CoinGecko Onchain pools
      const queryWord = upperWords.find((w) => w.length >= 2 && w.length <= 12) || trimmed;
      const searchJson = await cgFetch(
        `/onchain/search/pools?query=${encodeURIComponent(queryWord)}&network=solana&include=base_token`,
        60,
      );
      const baseId: string | undefined =
        searchJson?.data?.[0]?.relationships?.base_token?.data?.id;
      if (!baseId) {
        throw new Error(`Could not find Solana token matching "${trimmed}" on CoinGecko`);
      }
      mint = baseId.replace('solana_', '');
      fallbackSym = queryWord.slice(0, 8).toUpperCase();
    }
  }

  const poolsJson = await cgFetch(
    `/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/pools?include=dex,base_token&page=1`,
    20,
  );
  const pools = Array.isArray(poolsJson?.data) ? poolsJson.data : [];
  const included: Array<{ id: string; attributes?: { name?: string; symbol?: string; decimals?: number } }> =
    Array.isArray(poolsJson?.included) ? poolsJson.included : [];

  if (pools.length === 0) {
    throw new Error(`No active DEX pools found on CoinGecko for ${mint}`);
  }

  const topA = pools[0]?.attributes || {};
  const baseId = pools[0]?.relationships?.base_token?.data?.id || '';
  const baseObj = included.find((inc) => inc.id === baseId)?.attributes;

  const prices: Array<{ dexName: string; price: number }> = [];
  let totalLiq = 0;
  let totalVol = 0;

  for (const p of pools.slice(0, 6)) {
    const a = p.attributes || {};
    const liq = Number(a.reserve_in_usd || 0);
    const price = Number(a.token_price_usd || a.base_token_price_usd || 0);
    const vol = Number(a.volume_usd?.h24 || 0);
    if (liq < 3000 || price <= 0) continue;
    totalLiq += liq;
    totalVol += vol;
    const dexId = p.relationships?.dex?.data?.id || '';
    const dexObj = included.find((inc) => inc.id === dexId)?.attributes;
    prices.push({
      dexName: String(dexObj?.name || dexId || 'Solana DEX'),
      price,
    });
  }

  let spreadBps = 0;
  let bestVenue = prices[0]?.dexName || 'Jupiter';
  if (prices.length >= 2) {
    const minP = Math.min(...prices.map((x) => x.price));
    const maxP = Math.max(...prices.map((x) => x.price));
    if (minP > 0) spreadBps = Math.round(((maxP - minP) / minP) * 10_000);
    bestVenue = prices.reduce((a, b) => (b.price < a.price ? b : a)).dexName;
  }

  const topPoolAddress = String(topA.address || '');
  let momentumSignal: TokenIntel['momentumSignal'] = 'MEAN REVERSION';
  let rangeVolatilityPct = 0;

  if (topPoolAddress) {
    try {
      const ohlcvJson = await cgFetch(
        `/onchain/networks/solana/pools/${encodeURIComponent(topPoolAddress)}/ohlcv/hour?aggregate=1&limit=14`,
        30,
      );
      const list: number[][] = ohlcvJson?.data?.attributes?.ohlcv_list || [];
      const closes = list
        .slice()
        .reverse()
        .map((r) => Number(r[4]))
        .filter((n) => !Number.isNaN(n) && n > 0);
      if (closes.length >= 6) {
        const min = Math.min(...closes);
        const max = Math.max(...closes);
        rangeVolatilityPct = min > 0 ? Number((((max - min) / min) * 100).toFixed(2)) : 0;
        const recent = closes.slice(-4).reduce((a, b) => a + b, 0) / 4;
        const prev = closes.slice(-10, -4).reduce((a, b) => a + b, 0) / Math.max(1, closes.slice(-10, -4).length);
        if (recent > prev * 1.007) momentumSignal = 'BULLISH MOMENTUM';
        else if (recent < prev * 0.993) momentumSignal = 'BEARISH PRESSURE';
      }
    } catch {
      // keep default momentum
    }
  }

  const buys1h = Number(topA.transactions?.h1?.buys || 0);
  const sells1h = Number(topA.transactions?.h1?.sells || 0);
  const buySellRatio1h = Number((buys1h / Math.max(1, sells1h)).toFixed(2));

  return {
    symbol: String(baseObj?.symbol || fallbackSym).toUpperCase(),
    name: String(baseObj?.name || fallbackName),
    mint,
    decimals: Number(baseObj?.decimals ?? fallbackDec),
    priceUsd: Number(topA.token_price_usd || topA.base_token_price_usd || prices[0]?.price || 0),
    change24hPct: Number(topA.price_change_percentage?.h24 || 0),
    volume24hUsd: totalVol || Number(topA.volume_usd?.h24 || 0),
    liquidityUsd: totalLiq || Number(topA.reserve_in_usd || 0),
    buys1h,
    sells1h,
    buySellRatio1h,
    spreadBps,
    bestVenue,
    topPoolAddress,
    momentumSignal,
    rangeVolatilityPct,
  };
}
