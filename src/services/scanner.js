/**
 * AnchorFeed Scanner Service
 * Orchestrates data acquisition, risk scoring, and on-chain logging
 * Optimized with parallel processing and timeouts for hackathon demo
 */

import fs from "node:fs";
import path from "node:path";
import coingeckoService, { CoingeckoService } from "./coingecko.js";
import dexscreenerService from "./dexscreener.js";
import solanaService from "./solana.js";
import { calculateRiskScore, getRiskBadge } from "../utils/riskEngine.js";
import CONFIG from "../config/index.js";

// Helper: run promise with timeout
function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timeout after ${ms}ms`)), ms)
    ),
  ]);
}

// Helper: run promises with limited concurrency
async function limitedConcurrency(items, fn, concurrency = 3) {
  const results = [];
  const executing = [];
  for (const item of items) {
    const p = fn(item).then((r) => results.push(r));
    executing.push(p);
    if (executing.length >= concurrency) {
      await Promise.race(executing);
      // Remove settled promises
      const settled = executing.findIndex((ep) => ep === p);
      // Actually filter out settled
      for (let i = executing.length - 1; i >= 0; i--) {
        // We can't easily check if settled, so just continue
      }
    }
  }
  await Promise.allSettled(executing);
  return results;
}

// Better concurrency control
async function mapConcurrent(items, fn, concurrency = 3) {
  const queue = [...items];
  const results = [];
  const running = new Set();

  async function runNext() {
    if (queue.length === 0) return;
    const item = queue.shift();
    const promise = fn(item).then(
      (r) => {
        results.push(r);
        running.delete(promise);
        runNext();
      },
      (e) => {
        results.push({ error: e.message, item });
        running.delete(promise);
        runNext();
      }
    );
    running.add(promise);
    if (running.size >= concurrency) {
      await Promise.race(running);
    } else {
      runNext();
    }
  }

  // Start initial batch
  const starters = Array.from({ length: Math.min(concurrency, queue.length) }, () => runNext());
  await Promise.all(starters);

  // Wait for all to complete
  while (running.size > 0) {
    await Promise.race(running);
  }

  return results;
}

class ScannerService {
  constructor() {
    this.lastScanResults = null;
    this.lastScanTime = null;
    this.scanInProgress = false;
  }

  /**
   * Main scan function - acquires data, scores tokens, logs to devnet
   * Returns cached results immediately if scan in progress, otherwise starts new scan
   */
  async scan() {
    if (this.scanInProgress) {
      console.log("[Scanner] Scan already in progress, returning cached results");
      return this.lastScanResults || [];
    }

    this.scanInProgress = true;
    console.log("[Scanner] Starting token safety scan...");

    try {
      // 1+2. PRIMARY pipeline: DexScreener universe (batched, keyless, 429-proof)
      let enriched = null;
      try {
        enriched = await withTimeout(this._scanViaDexScreener(), 90000, "DS pipeline");
        console.log(`[Scanner] DS pipeline produced ${enriched.length} enriched tokens`);
      } catch (e) {
        console.warn("[Scanner] DS pipeline failed:", e.message);
      }

      if (!enriched || enriched.length === 0) {
        // LEGACY fallback: Coingecko-sourced candidates + per-token enrichment
        const candidates = await withTimeout(
          this._getSolanaCandidates(),
          60000,
          "Candidate fetching"
        );
        console.log(`[Scanner] Legacy CG path: ${candidates.length} Solana tokens`);

        if (candidates.length === 0) {
          console.warn("[Scanner] No Solana tokens found");
          this.scanInProgress = false;
          return [];
        }

        const limitedCandidates = candidates.slice(0, 15);
        enriched = await withTimeout(
          this._enrichCandidates(limitedCandidates),
          60000,
          "Enrichment"
        );
      }

      // 3. Score each token
      const scored = enriched
        .filter((t) => !t.error) // Filter out failed enrichments
        .map((token) => {
          try {
            const risk = calculateRiskScore(token);
            const badge = getRiskBadge(risk.score);
            return {
              ...token,
              score: risk.score,
              reasons: risk.reasons,
              breakdown: risk.breakdown,
              badge: badge.label,
              badgeClass: badge.class,
              badgeColor: badge.color,
            };
          } catch (e) {
            console.warn(`[Scanner] Scoring failed for ${token?.symbol || token?.id}:`, e.message);
            return null;
          }
        })
        .filter(Boolean);

      // 4. Sort by score descending (safest first)
      scored.sort((a, b) => b.score - a.score);

      // 5. Log top/bottom to devnet (memo transactions) - non-blocking
      const topN = scored.slice(0, CONFIG.onchain.topN);
      const bottomN = scored.slice(-CONFIG.onchain.bottomN).reverse();
      solanaService.logScanResults(topN, bottomN).catch((e) =>
        console.warn("[Scanner] Devnet logging failed:", e.message)
      );

      this.lastScanResults = scored;
      this.lastScanTime = Date.now();

      console.log(
        `[Scanner] Scan complete. Top: ${topN[0]?.symbol} (${topN[0]?.score}), Bottom: ${bottomN[0]?.symbol} (${bottomN[0]?.score})`
      );
      return scored;
    } catch (e) {
      console.error("[Scanner] Scan failed:", e.message);
      // Return cached results on failure
      this.scanInProgress = false;
      return this.lastScanResults || [];
    } finally {
      this.scanInProgress = false;
    }
  }

  /**
   * Persistent address book: resolved Coingecko→Solana mappings survive restarts,
   * so each token costs ONE detail call ever (tames public-API 429s).
   */
  _addressBookPath() {
    return path.join(process.cwd(), "data", "address-book.json");
  }

  _loadAddressBook() {
    try {
      return JSON.parse(fs.readFileSync(this._addressBookPath(), "utf8"));
    } catch {
      return {};
    }
  }

  _saveAddressBookEntry(entry) {
    try {
      fs.mkdirSync(path.dirname(this._addressBookPath()), { recursive: true });
      let book = this._loadAddressBook();
      book[entry.id] = { solanaAddress: entry.solanaAddress, symbol: entry.symbol, name: entry.name, updatedAt: Date.now() };
      fs.writeFileSync(this._addressBookPath(), JSON.stringify(book, null, 1));
    } catch (e) {
      console.warn("[Scanner] Address book write failed:", e.message);
    }
  }

  // Lite detail equivalent built from a /coins/markets row (no extra API call)
  _liteDetailFromMarketRow(row) {
    return {
      id: row.id,
      symbol: row.symbol,
      name: row.name,
      detail: {
        market_data: {
          current_price: { usd: row.current_price ?? 0 },
          total_volume: { usd: row.total_volume ?? 0 },
          fully_diluted_valuation: { usd: row.fdv ?? row.fully_diluted_valuation ?? 0 },
        },
      },
    };
  }

  // Resolve missing Solana addresses with SPACED single-flight detail calls
  async _resolveAddresses(ids, book, { maxResolve = 6, spacingMs = 1600 } = {}) {
    const resolved = [];
    let made = 0;
    for (const id of ids) {
      if (book[id]?.solanaAddress) continue;
      if (made >= maxResolve) break;
      try {
        const detail = await withTimeout(coingeckoService.getCoinDetail(id), 10000, `Detail:${id}`);
        const addr = CoingeckoService.extractSolanaAddress(detail);
        if (addr) {
          const entry = { id, solanaAddress: addr, symbol: detail.symbol, name: detail.name };
          this._saveAddressBookEntry(entry);
          resolved.push({ ...entry, detail });
        }
      } catch (e) {
        console.warn(`[Scanner] Address resolve failed for ${id}:`, e.message);
      }
      made++;
      await new Promise((r) => setTimeout(r, spacingMs));
    }
    return resolved;
  }

  /**
   * PRIMARY PIPELINE — DexScreener universe:
   * 2 discovery calls (profiles + boosts) → 1-2 BATCH metric calls → per-token RPC.
   * Zero Coingecko dependency at runtime (optional book linkage adds CG metadata).
   */
  async _scanViaDexScreener() {
    const [profiles, boosted] = await Promise.allSettled([
      dexscreenerService.getTopSolanaProfiles(30),
      dexscreenerService.getTopSolanaBoosted(30),
    ]);
    const addresses = [...new Set([
      ...(profiles.status === "fulfilled" ? profiles.value : []),
      ...(boosted.status === "fulfilled" ? boosted.value : []),
    ])].slice(0, 40);

    console.log(`[Scanner] DS universe: ${addresses.length} unique Solana mints`);
    if (addresses.length === 0) return [];

    const pairsMap = await dexscreenerService.batchGetSolanaPairs(addresses);
    console.log(`[Scanner] DS batch metrics for ${pairsMap.size} mints`);

    const book = this._loadAddressBook();
    const byAddress = new Map(Object.values(book).map((v) => [v.solanaAddress, v]));

    const enriched = [];
    for (const addr of addresses) {
      const pair = pairsMap.get(addr);
      const cg = byAddress.get(addr);
      const rawSym = pair?.baseToken?.symbol || cg?.symbol || addr.slice(0, 4);
      const name = pair?.baseToken?.name || cg?.name || "Unknown";

      let mintInfo = { mintAuthority: "unknown", freezeAuthority: "unknown", supply: 0 };
      try {
        mintInfo = await withTimeout(solanaService.getMintInfo(addr), 8000, `RPC:${rawSym}`);
      } catch (e) {
        // graceful: unknown authorities are an explicit risk-engine state
      }

      enriched.push({
        id: cg ? Object.keys(book).find((k) => book[k].solanaAddress === addr) || addr : addr,
        symbol: String(rawSym).toUpperCase(),
        name,
        coingeckoId: cg ? Object.keys(book).find((k) => book[k].solanaAddress === addr) || null : null,
        solanaAddress: addr,
        priceUsd: pair?.priceUsd ? parseFloat(pair.priceUsd) : 0,
        volume24h: pair?.volume?.h24 || 0,
        liquidityUsd: pair?.liquidity?.usd || 0,
        fdv: pair?.fdv || 0,
        pairCreatedAt: pair?.pairCreatedAt || null,
        mintAuthority: mintInfo.mintAuthority,
        freezeAuthority: mintInfo.freezeAuthority,
        supply: mintInfo.supply,
        txns24h: (pair?.txns?.h24?.buys || 0) + (pair?.txns?.h24?.sells || 0),
        source: "dexscreener-batch+solana-rpc" + (cg ? "+coingecko-book" : ""),
      });
    }
    return enriched;
  }

  /**
   * Hybrid sourcing v2 — MARKETS-FIRST + persistent address book:
   * 1 call to /coins/markets (solana-ecosystem) gives rank+volume for ~50 tokens;
   * addresses come from the on-disk book (each token costs ONE detail call EVER);
   * trending stays as a garnish limited to 4 unresolved coins. Falls back to
   * knownSolanaTokens when everything fails.
   */
  async _getSolanaCandidates() {
    const book = this._loadAddressBook();
    const candidates = []; // {id, symbol, name, detail, solanaAddress}
    const seen = new Set();

    const pushCandidate = (id, symbol, name, detail, solanaAddress) => {
      if (!solanaAddress || seen.has(id)) return;
      seen.add(id);
      candidates.push({
        id,
        symbol: symbol || id,
        name: name || id,
        detail,
        solanaAddress,
      });
    };

    // 1) PRIMARY: solana-ecosystem markets (single call, ranked by volume)
    try {
      const markets = await withTimeout(
        coingeckoService.getSolanaEcosystemTokens(),
        15000,
        "Markets fetch"
      );
      console.log(`[Scanner] Markets row count: ${markets.length}`);
      for (const row of markets.slice(0, 25)) {
        const bookHit = book[row.id]?.solanaAddress;
        if (bookHit) {
          pushCandidate(row.id, row.symbol, row.name, this._liteDetailFromMarketRow(row), bookHit);
        }
      }
      console.log(`[Scanner] Book hits: ${candidates.length}/${Math.min(markets.length, 25)}`);

      // Resolve a few missing addresses this scan (spaced, low pressure)
      const missing = markets.slice(0, 25).map((r) => r.id);
      const newlyResolved = await this._resolveAddresses(missing, book, { maxResolve: 6 });
      for (const nr of newlyResolved) {
        const row = markets.find((m) => m.id === nr.id);
        pushCandidate(nr.id, nr.symbol, nr.name, nr.detail ?? this._liteDetailFromMarketRow(row || {}), nr.solanaAddress);
      }
      console.log(`[Scanner] Newly resolved: ${newlyResolved.length}, candidates now ${candidates.length}`);
    } catch (e) {
      console.warn("[Scanner] Markets-first failed:", e.message);
    }

    // 2) GARNISH: trending (few calls, only for symbols lacking book entries)
    try {
      const trending = await withTimeout(coingeckoService.getTrending(), 12000, "Trending fetch");
      const trendingIds = trending.slice(0, 8).map((c) => c.id);
      const resolvedTrending = await this._resolveAddresses(trendingIds, book, { maxResolve: 4, spacingMs: 2000 });
      for (const nr of resolvedTrending) {
        pushCandidate(nr.id, nr.symbol, nr.name, nr.detail, nr.solanaAddress);
      }
      console.log(`[Scanner] Trending garnish added: ${resolvedTrending.length}`);
    } catch (e) {
      console.warn("[Scanner] Trending garnish failed:", e.message);
    }

    // 3) FALLBACK: known tokens from config
    if (candidates.length === 0) {
      console.log("[Scanner] Using known Solana tokens fallback...");
      const known = CONFIG.coingecko.knownSolanaTokens || [];
      const resolvedKnown = await this._resolveAddresses(known.slice(0, 10), book, { maxResolve: 8, spacingMs: 2000 });
      for (const nr of resolvedKnown) {
        pushCandidate(nr.id, nr.symbol, nr.name, nr.detail, nr.solanaAddress);
      }
      console.log(`[Scanner] Fallback resolved: ${resolvedKnown.length}`);
    }

    console.log(`[Scanner] Final candidate pool: ${candidates.length}`);
    return candidates;
  }

  /**
   * Enrich candidates with DexScreener pair data and Solana on-chain signals
   */
  async _enrichCandidates(candidates) {
    return mapConcurrent(
      candidates,
      async (candidate) => {
        const { solanaAddress, detail, id, symbol, name } = candidate;

        // Get DexScreener pair data with timeout
        let pairMetrics = {
          liquidityUsd: 0,
          fdv: 0,
          volume24h: 0,
          txns24h: 0,
          pairCreatedAt: null,
        };
        try {
          const bestPair = await withTimeout(
            dexscreenerService.getBestSolanaPair(solanaAddress),
            10000,
            `DexScreener:${symbol}`
          );
          if (bestPair) {
            pairMetrics = dexscreenerService.extractPairMetrics(bestPair);
          }
        } catch (e) {
          console.warn(`[Scanner] DexScreener failed for ${symbol}:`, e.message);
        }

        // Get Solana on-chain mint info (graceful degradation) with timeout
        let mintInfo = {
          mintAuthority: "unknown",
          freezeAuthority: "unknown",
          supply: 0,
        };
        try {
          mintInfo = await withTimeout(
            solanaService.getMintInfo(solanaAddress),
            10000,
            `SolanaRPC:${symbol}`
          );
        } catch (e) {
          console.warn(`[Scanner] Solana RPC failed for ${symbol}:`, e.message);
          mintInfo = {
            mintAuthority: "unknown",
            freezeAuthority: "unknown",
            supply: 0,
            error: e.message,
          };
        }

        // Market data from Coingecko
        const marketData = detail?.market_data || {};
        const currentPrice = marketData.current_price?.usd || 0;
        const totalVolume = marketData.total_volume?.usd || 0;

        return {
          id,
          symbol: symbol?.toUpperCase() || "UNK",
          name,
          coingeckoId: id,
          solanaAddress,
          priceUsd: currentPrice,
          volume24h: totalVolume || pairMetrics.volume24h,
          liquidityUsd: pairMetrics.liquidityUsd,
          fdv: pairMetrics.fdv || marketData.fully_diluted_valuation?.usd || 0,
          pairCreatedAt: pairMetrics.pairCreatedAt,
          mintAuthority: mintInfo.mintAuthority,
          freezeAuthority: mintInfo.freezeAuthority,
          supply: mintInfo.supply,
          txns24h: pairMetrics.txns24h,
          source: "coingecko+dexscreener+solana-rpc",
        };
      },
      3 // Max 3 concurrent enrichments
    );
  }

  /**
   * Get last scan results (for API)
   */
  getLastResults() {
    return this.lastScanResults || [];
  }

  getLastScanTime() {
    return this.lastScanTime;
  }
}

export const scannerService = new ScannerService();
export default scannerService;