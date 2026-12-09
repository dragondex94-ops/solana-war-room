'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  PublicKey,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
} from '@solana/web3.js';
import type { TokenIntel } from '@/lib/coingecko';
import type { WarRoomDebate } from '@/lib/gemini';

interface SolanaProvider {
  publicKey?: { toString(): string };
  connect: () => Promise<{ publicKey?: { toString(): string } } | boolean | void>;
  disconnect?: () => Promise<void>;
  signAndSendTransaction: (
    tx: VersionedTransaction | Transaction,
  ) => Promise<{ signature: string }>;
}

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const JUP_HOSTS = ['https://api.jup.ag/swap/v1', 'https://lite-api.jup.ag/swap/v1'];
const QUICK_TOKENS = ['JUP', 'SKR', 'WIF', 'BONK', 'PYTH'];

function fmtUsd(n: number): string {
  if (!n || Number.isNaN(n)) return '$0';
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

function fmtPrice(n: number): string {
  if (!n || Number.isNaN(n)) return '—';
  if (n >= 0.001) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(7)}`;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export default function WarRoomPage() {
  const [activeToken, setActiveToken] = useState('JUP');
  const [customInput, setCustomInput] = useState('');
  const [loadingDebate, setLoadingDebate] = useState(true);
  const [intel, setIntel] = useState<TokenIntel | null>(null);
  const [debate, setDebate] = useState<WarRoomDebate | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [walletAddr, setWalletAddr] = useState<string | null>(null);
  const [solBalance, setSolBalance] = useState<number | null>(null);
  const [txLoading, setTxLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [txSig, setTxSig] = useState<string | null>(null);

  const runDebate = useCallback(async (query: string, label?: string) => {
    setLoadingDebate(true);
    setErrorMsg(null);
    setStatusMsg(null);
    setTxSig(null);
    if (label) setActiveToken(label);

    try {
      const res = await fetch('/api/war-room/debate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || 'Debate failed');
      setIntel(json.intel);
      setDebate(json.debate);
      setActiveToken(json.intel.symbol);
    } catch (e) {
      setErrorMsg((e as Error).message);
    } finally {
      setLoadingDebate(false);
    }
  }, []);

  useEffect(() => {
    runDebate('JUP', 'JUP');
  }, [runDebate]);

  const getProvider = (): SolanaProvider | null => {
    if (typeof window === 'undefined') return null;
    const w = window as unknown as {
      solana?: SolanaProvider;
      solflare?: SolanaProvider;
      phantom?: { solana?: SolanaProvider };
    };
    return w.phantom?.solana || w.solflare || w.solana || null;
  };

  const loadBalance = useCallback(async (addr: string) => {
    try {
      const res = await fetch(`/api/rpc/balance?address=${encodeURIComponent(addr)}`);
      const json = await res.json();
      if (json.ok && typeof json.sol === 'number') {
        setSolBalance(json.sol);
      }
    } catch {
      setSolBalance(null);
    }
  }, []);

  const handleWallet = async () => {
    const provider = getProvider();
    if (!provider) {
      setErrorMsg('Install Solflare or Phantom browser extension to execute trades.');
      return;
    }
    if (walletAddr) {
      await provider.disconnect?.().catch(() => {});
      setWalletAddr(null);
      setSolBalance(null);
      return;
    }
    try {
      const res = await provider.connect();
      const pk =
        typeof res === 'object' && res !== null && res.publicKey
          ? res.publicKey
          : provider.publicKey;
      if (!pk) throw new Error('Wallet public key missing');
      const addr = pk.toString();
      setWalletAddr(addr);
      loadBalance(addr);
      setErrorMsg(null);
    } catch (e) {
      setErrorMsg((e as Error).message);
    }
  };

  const handleExecuteOrder = async () => {
    if (!intel || !debate) return;
    if (!walletAddr) {
      await handleWallet();
      return;
    }
    const provider = getProvider();
    if (!provider) return;

    setTxLoading(true);
    setStatusMsg(null);
    setTxSig(null);
    try {
      const lamports = Math.round(debate.recommendedSol * 1e9);
      const params = `inputMint=${SOL_MINT}&outputMint=${intel.mint}&amount=${lamports}&slippageBps=50`;
      let quote = null;
      let activeHost = JUP_HOSTS[0];

      for (const host of JUP_HOSTS) {
        try {
          const qr = await fetch(`${host}/quote?${params}`);
          if (!qr.ok) continue;
          const qj = await qr.json();
          if (qj?.outAmount) {
            quote = qj;
            activeHost = host;
            break;
          }
        } catch {}
      }
      if (!quote) throw new Error('No Jupiter swap route available');

      const sr = await fetch(`${activeHost}/swap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quoteResponse: quote,
          userPublicKey: walletAddr,
          wrapAndUnwrapSol: true,
          dynamicComputeUnitLimit: true,
          prioritizationFeeLamports: 'auto',
        }),
      });
      const sj = await sr.json();
      if (!sr.ok || !sj.swapTransaction) throw new Error(sj.error || 'Swap build failed');

      const tx = VersionedTransaction.deserialize(base64ToUint8Array(sj.swapTransaction));
      const { signature } = await provider.signAndSendTransaction(tx);
      setTxSig(signature);
      setStatusMsg(`Executed ${debate.recommendedSol} SOL → ${intel.symbol} on Mainnet!`);
      loadBalance(walletAddr);
    } catch (e) {
      setStatusMsg(`Cancelled / Error: ${(e as Error).message}`);
    } finally {
      setTxLoading(false);
    }
  };

  const handlePublishMemo = async () => {
    if (!intel || !debate) return;
    if (!walletAddr) {
      await handleWallet();
      return;
    }
    const provider = getProvider();
    if (!provider) return;

    setTxLoading(true);
    setStatusMsg(null);
    setTxSig(null);
    try {
      const bhRes = await fetch('/api/rpc/blockhash');
      const bhJson = await bhRes.json();
      if (!bhJson.ok || !bhJson.blockhash) throw new Error('Failed to fetch Solana blockhash');

      const memoText = `Solana AI War Room | ${intel.symbol} | Verdict: ${debate.verdict} (${debate.convictionScore}/100) | Bull:${debate.bullScore} Risk:${debate.riskScore} | CoinGecko Liq:${fmtUsd(intel.liquidityUsd)}`;
      const tx = new Transaction({
        recentBlockhash: bhJson.blockhash,
        feePayer: new PublicKey(walletAddr),
      }).add(
        new TransactionInstruction({
          keys: [{ pubkey: new PublicKey(walletAddr), isSigner: true, isWritable: true }],
          programId: MEMO_PROGRAM_ID,
          data: Buffer.from(memoText, 'utf-8'),
        }),
      );

      const { signature } = await provider.signAndSendTransaction(tx);
      setTxSig(signature);
      setStatusMsg(`AI Verdict anchored on Solana Mainnet via Memo!`);
    } catch (e) {
      setStatusMsg(`Cancelled / Error: ${(e as Error).message}`);
    } finally {
      setTxLoading(false);
    }
  };

  const handleCopyBlink = () => {
    if (!intel) return;
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://agent.seekerclub.app';
    const blinkUrl = `https://dial.to/?action=solana-action:${origin}/api/actions/${intel.mint}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(blinkUrl).catch(() => {});
    }
    setStatusMsg(`Copied Solana Blink URL for ${intel.symbol}!`);
  };

  return (
    <div className="min-h-screen arena-bg px-4 sm:px-6 py-4">
      <div className="max-w-7xl mx-auto space-y-4">
        {/* Top Arena Bar */}
        <header className="glass-card border border-purple-500/25 rounded-2xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-400 via-amber-400 to-rose-500 flex items-center justify-center font-black text-slate-950 text-lg shadow-lg">
              ⚔
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-black tracking-tight text-white">
                  Solana AI War Room
                </h1>
                <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-400/30">
                  3-Agent Debate Arena
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Bull vs. Skeptic vs. Chief Judge • Live CoinGecko Onchain Data + Jupiter V1 &amp; Blinks
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden md:flex items-center gap-2 text-xs font-mono text-slate-300 bg-slate-950/90 border border-slate-800 px-3 py-2 rounded-xl">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>{debate?.usedGemini ? 'Gemini 2.5 Live' : 'CoinGecko Quant Engine'}</span>
            </div>
            <button
              type="button"
              onClick={handleWallet}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold border transition ${
                walletAddr
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : 'bg-purple-600 hover:bg-purple-500 text-white border-purple-400'
              }`}
            >
              {walletAddr
                ? `${walletAddr.slice(0, 4)}...${walletAddr.slice(-4)}${
                    solBalance !== null ? ` • ${solBalance.toFixed(3)} SOL` : ''
                  }`
                : 'Connect Wallet'}
            </button>
          </div>
        </header>

        {/* Target Selector & Custom Input */}
        <section className="glass-card border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 mr-1">
              Debate Target:
            </span>
            {QUICK_TOKENS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => runDebate(t, t)}
                disabled={loadingDebate}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold border transition ${
                  activeToken === t
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (customInput.trim()) {
                runDebate(customInput.trim());
                setCustomInput('');
              }
            }}
            className="flex flex-1 min-w-[260px] max-w-xl gap-2"
          >
            <input
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value)}
              placeholder="Enter any Solana ticker or CA (e.g. RAY, POPCAT, or mint)..."
              className="flex-1 bg-slate-950 border border-slate-800 focus:border-amber-400 rounded-xl px-3.5 py-2 text-xs text-white font-mono outline-none"
            />
            <button
              type="submit"
              disabled={loadingDebate}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-400 via-amber-400 to-rose-400 text-slate-950 text-xs font-black shrink-0 hover:opacity-90"
            >
              {loadingDebate ? 'Debating...' : 'Start Debate ⚔'}
            </button>
          </form>
        </section>

        {errorMsg ? (
          <div className="rounded-xl p-3 bg-rose-500/15 border border-rose-500/40 text-xs font-semibold text-rose-200">
            {errorMsg}
          </div>
        ) : null}

        {/* 3-Agent Debate Arena Grid */}
        <main className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Agent 1: Alpha Bull */}
          <article className="glass-card border border-emerald-500/35 rounded-2xl p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-300 font-black">
                    🐂
                  </div>
                  <div>
                    <h2 className="text-sm font-black text-emerald-300 uppercase tracking-wide">
                      Alpha Bull Agent
                    </h2>
                    <p className="text-[11px] text-slate-400 font-mono">Momentum &amp; Flow Hunter</p>
                  </div>
                </div>
                <span className="text-xs font-mono font-extrabold px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                  {debate ? `+${debate.bullScore} BULL` : '...'}
                </span>
              </div>

              {intel ? (
                <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                  <div className="rounded-lg bg-slate-950/90 border border-slate-800 p-2">
                    <div className="text-[10px] text-slate-400">24H Volume</div>
                    <div className="font-bold text-emerald-300">{fmtUsd(intel.volume24hUsd)}</div>
                  </div>
                  <div className="rounded-lg bg-slate-950/90 border border-slate-800 p-2">
                    <div className="text-[10px] text-slate-400">1H Buy/Sell</div>
                    <div className="font-bold text-emerald-300">{intel.buySellRatio1h}x</div>
                  </div>
                </div>
              ) : null}

              <div className="rounded-xl bg-slate-950/85 border border-emerald-500/20 p-3.5 min-h-[100px]">
                <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                  {loadingDebate ? 'Scanning CoinGecko Onchain pools & 1H order flow...' : debate?.bullArgument}
                </p>
              </div>
            </div>

            <div className="text-[11px] font-mono text-emerald-400/80">
              Live Price: {intel ? fmtPrice(intel.priceUsd) : '—'} • {intel?.momentumSignal || '—'}
            </div>
          </article>

          {/* Agent 2: Risk Skeptic */}
          <article className="glass-card border border-rose-500/35 rounded-2xl p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-rose-500/20 border border-rose-400/40 flex items-center justify-center text-rose-300 font-black">
                    🛡
                  </div>
                  <div>
                    <h2 className="text-sm font-black text-rose-300 uppercase tracking-wide">
                      Risk Skeptic Agent
                    </h2>
                    <p className="text-[11px] text-slate-400 font-mono">Liquidity &amp; Spread Auditor</p>
                  </div>
                </div>
                <span className="text-xs font-mono font-extrabold px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-400/30">
                  {debate ? `${debate.riskScore} RISK` : '...'}
                </span>
              </div>

              {intel ? (
                <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                  <div className="rounded-lg bg-slate-950/90 border border-slate-800 p-2">
                    <div className="text-[10px] text-slate-400">Pool Liquidity</div>
                    <div className="font-bold text-rose-300">{fmtUsd(intel.liquidityUsd)}</div>
                  </div>
                  <div className="rounded-lg bg-slate-950/90 border border-slate-800 p-2">
                    <div className="text-[10px] text-slate-400">DEX Spread</div>
                    <div className="font-bold text-rose-300">{intel.spreadBps} bps</div>
                  </div>
                </div>
              ) : null}

              <div className="rounded-xl bg-slate-950/85 border border-rose-500/20 p-3.5 min-h-[100px]">
                <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                  {loadingDebate ? 'Auditing cross-DEX slippage & volatility range...' : debate?.bearArgument}
                </p>
              </div>
            </div>

            <div className="text-[11px] font-mono text-rose-400/80">
              24H Change: {intel ? `${intel.change24hPct >= 0 ? '+' : ''}${intel.change24hPct.toFixed(1)}%` : '—'} • Range Vol: {intel?.rangeVolatilityPct || 0}%
            </div>
          </article>

          {/* Agent 3: Chief Judge */}
          <article className="glass-card border border-amber-400/45 rounded-2xl p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-300 font-black">
                    ⚖
                  </div>
                  <div>
                    <h2 className="text-sm font-black text-amber-300 uppercase tracking-wide">
                      Chief Judge Agent
                    </h2>
                    <p className="text-[11px] text-slate-400 font-mono">Consensus &amp; Risk Sizing</p>
                  </div>
                </div>
                <span
                  className={`text-xs font-mono font-extrabold px-2.5 py-0.5 rounded border ${
                    debate?.verdict === 'BUY'
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                      : debate?.verdict === 'WAIT'
                        ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                        : 'bg-rose-500/20 text-rose-300 border-rose-400/40'
                  }`}
                >
                  {debate ? `${debate.verdict} ${debate.recommendedSol} SOL` : '...'}
                </span>
              </div>

              <div className="rounded-xl bg-slate-950/90 border border-slate-800 p-3 space-y-1.5">
                <div className="flex justify-between text-xs font-mono">
                  <span className="text-slate-400">Net Consensus Score</span>
                  <span className="font-extrabold text-amber-300">
                    {debate ? `${debate.convictionScore} / 100` : '—'}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-rose-500 via-amber-400 to-emerald-400 transition-all duration-500"
                    style={{ width: `${debate?.convictionScore || 0}%` }}
                  />
                </div>
              </div>

              <div className="rounded-xl bg-slate-950/85 border border-amber-400/25 p-3.5 min-h-[100px]">
                <p className="text-xs sm:text-sm text-slate-100 leading-relaxed">
                  {loadingDebate ? 'Weighing Bull vs. Skeptic evidence...' : debate?.judgeSummary}
                </p>
              </div>
            </div>

            <div className="text-[11px] font-mono text-amber-300/80">
              Best Venue: {intel?.bestVenue || 'Jupiter'} • 0.5% Slippage Guard
            </div>
          </article>
        </main>

        {/* Agent Tool Trace Strip */}
        {debate?.toolTrace?.length ? (
          <section className="glass-card border border-slate-800 rounded-2xl p-4 space-y-2">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-purple-300">
              Live CoinGecko &amp; Agent Tool Trace
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2 font-mono text-[11px]">
              {debate.toolTrace.map((t, i) => (
                <div key={i} className="rounded-xl bg-slate-950/90 border border-slate-800 p-2.5 space-y-1">
                  <div className="text-amber-300 truncate">{t.step}</div>
                  <div className="text-emerald-300 truncate">✓ {t.result}</div>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* Execution & On-Chain Verdict Dock */}
        <footer className="glass-card border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={txLoading || !intel || !debate}
              onClick={handleExecuteOrder}
              className="px-5 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-black transition"
            >
              {txLoading
                ? 'Waiting for Wallet...'
                : intel && debate
                  ? `Execute Judge Order (${debate.recommendedSol} SOL → ${intel.symbol}) →`
                  : 'Execute Order'}
            </button>
            <button
              type="button"
              disabled={txLoading || !intel || !debate}
              onClick={handlePublishMemo}
              className="px-4 py-3 rounded-xl bg-purple-600/25 hover:bg-purple-600/40 border border-purple-400/40 text-purple-200 text-xs font-extrabold transition"
            >
              Publish Verdict On-Chain (Memo)
            </button>
            <button
              type="button"
              disabled={!intel}
              onClick={handleCopyBlink}
              className="px-4 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-amber-400/40 text-amber-300 text-xs font-extrabold transition"
            >
              Copy Solana Blink URL
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {statusMsg ? (
              <div className="text-xs font-mono font-bold px-3.5 py-2 rounded-xl bg-amber-500/15 border border-amber-400/40 text-amber-200">
                {statusMsg}
              </div>
            ) : null}
            {txSig ? (
              <a
                href={`https://solscan.io/tx/${txSig}`}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-extrabold px-3.5 py-2 rounded-xl bg-emerald-500/15 border border-emerald-400/40 text-emerald-300"
              >
                View on Solscan →
              </a>
            ) : null}
          </div>
        </footer>
      </div>
    </div>
  );
}
