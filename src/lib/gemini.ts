import type { TokenIntel } from './coingecko';

export interface WarRoomDebate {
  usedGemini: boolean;
  geminiModel?: string;
  geminiError?: string;
  bullScore: number;
  riskScore: number;
  convictionScore: number;
  verdict: 'BUY' | 'WAIT' | 'AVOID';
  recommendedSol: number;
  bullArgument: string;
  bearArgument: string;
  judgeSummary: string;
  toolTrace: Array<{ step: string; result: string }>;
}

function fmtUsd(n: number): string {
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

function buildDeterministicDebate(
  intel: TokenIntel,
  userGoal: string,
  geminiError?: string,
): WarRoomDebate {
  const bullPts =
    (intel.buySellRatio1h >= 1.15 ? 25 : 10) +
    (intel.momentumSignal === 'BULLISH MOMENTUM' ? 25 : intel.momentumSignal === 'MEAN REVERSION' ? 15 : 5) +
    (intel.liquidityUsd >= 500_000 ? 25 : 12) +
    (intel.change24hPct >= 0 ? 15 : 8);

  const riskPts =
    (intel.liquidityUsd < 150_000 ? 35 : 12) +
    (intel.spreadBps > 120 ? 25 : 10) +
    (intel.rangeVolatilityPct > 8 ? 20 : 8) +
    (intel.change24hPct < -5 ? 20 : 6);

  const bullScore = Math.min(96, Math.max(45, bullPts));
  const riskScore = Math.min(92, Math.max(18, riskPts));
  const convictionScore = Math.min(95, Math.max(25, Math.round(50 + (bullScore - riskScore) * 0.65)));

  const verdict: WarRoomDebate['verdict'] =
    convictionScore >= 65 ? 'BUY' : convictionScore >= 45 ? 'WAIT' : 'AVOID';
  const recommendedSol = verdict === 'BUY' ? 0.05 : verdict === 'WAIT' ? 0.02 : 0.01;

  return {
    usedGemini: false,
    geminiError,
    bullScore,
    riskScore,
    convictionScore,
    verdict,
    recommendedSol,
    bullArgument: `${intel.symbol} posts ${fmtUsd(intel.volume24hUsd)} in 24H DEX volume with a ${intel.buySellRatio1h}x 1H buy/sell ratio (${intel.buys1h} buys vs ${intel.sells1h} sells) and ${intel.momentumSignal.toLowerCase()} on CoinGecko OHLCV.`,
    bearArgument: `Cross-DEX spread sits at ${intel.spreadBps} bps with ${intel.rangeVolatilityPct}% intraday range volatility and ${intel.change24hPct.toFixed(1)}% 24H change. Watch pool depth (${fmtUsd(intel.liquidityUsd)}) before scaling size.`,
    judgeSummary: `Consensus for ${intel.symbol}${userGoal ? ` (${userGoal})` : ''}: ${verdict} with ${recommendedSol} SOL routed via ${intel.bestVenue} and Jupiter v1 slippage protection.`,
    toolTrace: [
      { step: `cg_resolve_token("${intel.symbol}")`, result: `Mint ${intel.mint.slice(0, 6)}...${intel.mint.slice(-4)}` },
      { step: `cg_onchain_pools(network="solana")`, result: `Liq ${fmtUsd(intel.liquidityUsd)} • Spread ${intel.spreadBps} bps` },
      { step: `cg_ohlcv_1h(pool="${intel.topPoolAddress.slice(0, 6)}...")`, result: `${intel.momentumSignal} (${intel.rangeVolatilityPct}% vol)` },
      { step: `judge_consensus(bull=${bullScore}, risk=${riskScore})`, result: `${verdict} ${recommendedSol} SOL (${convictionScore}/100)` },
    ],
  };
}

async function discoverActiveModels(geminiKey: string): Promise<string[]> {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(geminiKey)}`,
      { cache: 'no-store' },
    );
    if (!res.ok) return [];
    const json = await res.json();
    const list: Array<{ name?: string; supportedGenerationMethods?: string[] }> =
      Array.isArray(json?.models) ? json.models : [];
    return list
      .filter(
        (m) =>
          m.name &&
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent') &&
          !m.name.includes('embedding') &&
          !m.name.includes('image') &&
          !m.name.includes('tts'),
      )
      .map((m) => String(m.name).replace(/^models\//, ''))
      .filter((n) => /flash|hydrogen|carbon|neon|gemini/i.test(n))
      .slice(0, 6);
  } catch {
    return [];
  }
}

export async function runWarRoomDebate(
  intel: TokenIntel,
  userGoal: string,
): Promise<WarRoomDebate> {
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!geminiKey) {
    return buildDeterministicDebate(intel, userGoal, 'GEMINI_API_KEY missing on server');
  }

  const prompt = `You are orchestrating a 3-agent Solana trading debate ("Alpha Bull", "Risk Skeptic", "Chief Judge") grounded ONLY in these live CoinGecko Onchain metrics:
Token: ${intel.symbol} (${intel.name}, mint ${intel.mint})
User Goal: ${userGoal || `Evaluate ${intel.symbol} for a Solana DEX trade`}
Price USD: $${intel.priceUsd}
24h Change: ${intel.change24hPct.toFixed(2)}%
24h DEX Volume: ${fmtUsd(intel.volume24hUsd)}
Total Pool Liquidity: ${fmtUsd(intel.liquidityUsd)}
1H Buys / Sells: ${intel.buys1h} / ${intel.sells1h} (ratio ${intel.buySellRatio1h}x)
Cross-DEX Spread: ${intel.spreadBps} bps (Best venue: ${intel.bestVenue})
1H OHLCV Momentum: ${intel.momentumSignal} (Range Volatility: ${intel.rangeVolatilityPct}%)

Return STRICT JSON matching this schema:
{
  "bullScore": integer 40-98,
  "riskScore": integer 15-95,
  "convictionScore": integer 20-96,
  "verdict": "BUY" | "WAIT" | "AVOID",
  "recommendedSol": number (0.01 to 0.1),
  "bullArgument": "2 concise sentences citing the exact bullish CoinGecko numbers above",
  "bearArgument": "2 concise sentences citing the exact risk/spread/volatility CoinGecko numbers above",
  "judgeSummary": "2 concise sentences weighing both agents and explaining the final verdict & SOL sizing"
}`;

  const primaryModels = [
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
    'gemini-2.5-flash-lite',
  ];
  let modelsToTry = [...primaryModels];
  let lastError = 'Unknown Gemini error';
  let discoveredOnce = false;

  for (let idx = 0; idx < modelsToTry.length; idx += 1) {
    const model = modelsToTry[idx];
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.35,
              responseMimeType: 'application/json',
            },
          }),
          cache: 'no-store',
          signal: AbortSignal.timeout(6500),
        },
      );

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        lastError = `${model} HTTP ${res.status}: ${errBody.slice(0, 140)}`;
        if (idx === primaryModels.length - 1 && !discoveredOnce) {
          discoveredOnce = true;
          const discovered = await discoverActiveModels(geminiKey);
          for (const d of discovered) {
            if (!modelsToTry.includes(d)) modelsToTry.push(d);
          }
        }
        continue;
      }

      const json = await res.json();
      let rawText = String(json?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
      if (!rawText) {
        lastError = `${model} empty response`;
        continue;
      }

      rawText = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const parsed = JSON.parse(rawText);
      const fallback = buildDeterministicDebate(intel, userGoal);
      const verdict: WarRoomDebate['verdict'] =
        parsed.verdict === 'BUY' || parsed.verdict === 'WAIT' || parsed.verdict === 'AVOID'
          ? parsed.verdict
          : fallback.verdict;

      const recSol = Math.min(0.25, Math.max(0.01, Number(parsed.recommendedSol) || fallback.recommendedSol));
      const conv = Number(parsed.convictionScore) || fallback.convictionScore;

      return {
        usedGemini: true,
        geminiModel: model,
        bullScore: Number(parsed.bullScore) || fallback.bullScore,
        riskScore: Number(parsed.riskScore) || fallback.riskScore,
        convictionScore: conv,
        verdict,
        recommendedSol: recSol,
        bullArgument: String(parsed.bullArgument || fallback.bullArgument),
        bearArgument: String(parsed.bearArgument || fallback.bearArgument),
        judgeSummary: String(parsed.judgeSummary || fallback.judgeSummary),
        toolTrace: [
          ...fallback.toolTrace.slice(0, 3),
          {
            step: `${model.replace(/[^a-z0-9]+/gi, '_')}(${intel.symbol})`,
            result: `${verdict} ${recSol} SOL (${conv}/100)`,
          },
        ],
      };
    } catch (e) {
      lastError = `${model}: ${(e as Error).message}`;
    }
  }

  return buildDeterministicDebate(intel, userGoal, lastError);
}
