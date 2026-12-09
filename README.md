# Solana AI War Room

Multi-agent debate arena for Solana trading (**Alpha Bull** vs **Risk Skeptic** vs **Chief Judge**) powered by **Gemini 2.5 Flash**, **CoinGecko Onchain API**, **Jupiter Swap v1**, **Solana Memo**, and **Solana Blinks**.

Built for the **Long Tail Hackathon: AI Agents with CoinGecko Data**.

## Features
- **3-Agent Debate Arena**: Alpha Bull (momentum & flow), Risk Skeptic (liquidity & spread auditor), and Chief Judge (consensus score & sizing) debate any Solana token in real time.
- **Live CoinGecko Onchain Grounding**: Server-side routes fetch live Raydium/Orca/Meteora pool depth, 24h volume, 1h buy/sell ratios, spreads in bps, and 1h OHLCV momentum.
- **1-Click Execution & On-Chain Proof**: Execute the Chief Judge's recommended order via Jupiter v1, anchor the AI verdict on Solana Mainnet via Memo, or copy a live Solana Blink URL (`/api/actions/[mint]`).

## Environment Variables
Copy `.env.example` to `.env.local` and fill in:
- `COINGECKO_API_KEY`
- `COINGECKO_TIER` (`pro` or `demo`)
- `GEMINI_API_KEY` (from Google AI Studio)
- `SOLANA_RPC_URL` (optional, defaults to Solana Mainnet RPC)

## Local Development
```bash
npm install
npm run dev
```
