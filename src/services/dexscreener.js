/**
 * DexScreener Public API Service
 * No API key required
 * Provides liquidity depth, FDV, transaction counts for Solana pairs
 */

import { cache } from "../utils/cache.js";
import CONFIG from "../config/index.js";

const { dexscreener } = CONFIG;

class DexScreenerService {
  constructor() {
    this.baseUrl = dexscreener.baseUrl;
  }

  async _fetch(url) {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      throw new Error(`DexScreener API error: ${response.status}`);
    }
    return response.json();
  }

  async _cachedFetch(key, fetchFn, ttlMs = CONFIG.cache.ttlMs) {
    const cached = cache.get(key);
    if (cached) return cached;
    const data = await fetchFn();
    cache.set(key, data, ttlMs);
    return data;
  }

  /**
   * Get token pair data by Solana mint address
   * Returns liquidity.usd, fdv, txns, pairCreatedAt, etc.
   */
  async getTokenPairs(mintAddress) {
    return this._cachedFetch(`dex:${mintAddress}`, async () => {
      const url = `${this.baseUrl}${dexscreener.tokenEndpoint(mintAddress)}`;
      const data = await this._fetch(url);
      return data.pairs || [];
    });
  }

  /**
   * Get the best (highest liquidity) Solana pair for a token
   */
  async getBestSolanaPair(mintAddress) {
    const pairs = await this.getTokenPairs(mintAddress);
    const solanaPairs = pairs.filter(
      (p) => p.chainId === "solana" && p.liquidity?.usd > 0
    );
    if (solanaPairs.length === 0) return null;

    // Sort by liquidity descending
    solanaPairs.sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0));
    return solanaPairs[0];
  }

  /**
   * Discovery: recently-profiled Solana tokens (live "who's hot" universe)
   */
  async getTopSolanaProfiles(limit = 30) {
    const data = await this._cachedFetch("ds:profiles", async () =>
      this._fetch("https://api.dexscreener.com/token-profiles/latest/v1")
    );
    return data
      .filter((x) => x.chainId === "solana" && x.tokenAddress)
      .map((x) => x.tokenAddress)
      .slice(0, limit);
  }

  /**
   * Discovery: boosted (promoted) Solana tokens — active attention signal
   */
  async getTopSolanaBoosted(limit = 30) {
    const data = await this._cachedFetch("ds:boosts-top", async () =>
      this._fetch("https://api.dexscreener.com/token-boosts/top/v1")
    );
    return data
      .filter((x) => x.chainId === "solana" && x.tokenAddress)
      .map((x) => x.tokenAddress)
      .slice(0, limit);
  }

  /**
   * BATCH pair metrics: /latest/dex/tokens accepts comma-separated mints (≤30).
   * Returns Map<address, bestSolanaPair>.
   */
  async batchGetSolanaPairs(addresses) {
    const batches = [];
    for (let i = 0; i < addresses.length; i += 30) {
      batches.push(addresses.slice(i, i + 30));
    }
    const out = new Map();
    for (const batch of batches) {
      const key = `ds:batch:${batch.slice(0, 3).join(",")}:${batch.length}`;
      const data = await this._cachedFetch(key, async () =>
        this._fetch(`${this.baseUrl}/tokens/${batch.join(",")}`)
      );
      const pairs = data?.pairs || [];
      for (const p of pairs) {
        if (p.chainId !== "solana" || !p.baseToken?.address) continue;
        if (p.liquidity?.usd > (out.get(p.baseToken.address)?.liquidity?.usd || 0)) {
          out.set(p.baseToken.address, p);
        } else if (!out.has(p.baseToken.address)) {
          out.set(p.baseToken.address, p);
        }
      }
    }
    return out;
  }

  /**
   * Extract key metrics from a pair
   */
  extractPairMetrics(pair) {
    if (!pair) return null;
    return {
      liquidityUsd: pair.liquidity?.usd || 0,
      fdv: pair.fdv || 0,
      volume24h: pair.volume?.h24 || 0,
      txns24h: (pair.txns?.h24?.buys || 0) + (pair.txns?.h24?.sells || 0),
      pairCreatedAt: pair.pairCreatedAt || null,
      dexId: pair.dexId || "unknown",
      pairAddress: pair.pairAddress || null,
    };
  }
}

export const dexscreenerService = new DexScreenerService();
export default dexscreenerService;