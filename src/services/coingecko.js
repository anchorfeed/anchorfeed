/**
 * Coingecko Public API Service
 * No API key required, respects rate limits (~10-30 calls/min)
 * Hybrid sourcing: trending + solana-ecosystem markets fallback
 */

import { cache } from "../utils/cache.js";
import CONFIG from "../config/index.js";

const { coingecko } = CONFIG;

class CoingeckoService {
  constructor() {
    this.lastRequestTime = 0;
    this.baseUrl = coingecko.baseUrl;
    this.retryCount = 0;
    this.maxRetries = 3;
  }

  async _rateLimitedFetch(url) {
    const now = Date.now();
    const elapsed = now - this.lastRequestTime;
    // Increased rate limit to 6s to be safer with public API
    const effectiveRateLimit = 6000;
    if (elapsed < effectiveRateLimit) {
      await new Promise((r) => setTimeout(r, effectiveRateLimit - elapsed));
    }
    this.lastRequestTime = Date.now();

    const response = await fetch(url, {
      headers: { Accept: "application/json" },
    });

    if (!response.ok) {
      if (response.status === 429 && this.retryCount < this.maxRetries) {
        // Rate limited - exponential backoff
        this.retryCount++;
        const backoffMs = 5000 * this.retryCount;
        console.warn(`[Coingecko] Rate limited (429), retry ${this.retryCount}/${this.maxRetries} after ${backoffMs}ms`);
        await new Promise((r) => setTimeout(r, backoffMs));
        this.lastRequestTime = Date.now();
        return this._rateLimitedFetch(url);
      }
      this.retryCount = 0;
      throw new Error(`Coingecko API error: ${response.status}`);
    }
    this.retryCount = 0;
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
   * Get trending coins from Coingecko
   * Returns array of { id, symbol, name, score, ... }
   */
  async getTrending() {
    return this._cachedFetch("trending", async () => {
      const url = `${this.baseUrl}${coingecko.endpoints.trending}`;
      const data = await this._rateLimitedFetch(url);
      return data.coins?.map((c) => c.item) || [];
    });
  }

  /**
   * Get detailed coin data by Coingecko ID
   * Includes market_data, liquidity proxies, links, platforms (Solana contract address)
   */
  async getCoinDetail(id) {
    return this._cachedFetch(`coin:${id}`, async () => {
      const url = `${this.baseUrl}${coingecko.endpoints.coinDetail(id)}`;
      const data = await this._rateLimitedFetch(url);
      return data;
    });
  }

  /**
   * Get Solana ecosystem tokens sorted by volume (fallback when trending has <5 Solana tokens)
   * Hybrid sourcing as documented in README
   */
  async getSolanaEcosystemTokens() {
    return this._cachedFetch("solana-ecosystem", async () => {
      const params = new URLSearchParams(coingecko.marketsParams);
      const url = `${this.baseUrl}${coingecko.endpoints.solanaEcosystem}?${params}`;
      const data = await this._rateLimitedFetch(url);
      return data || [];
    });
  }

  /**
   * Extract Solana contract address from coin detail platforms
   */
  static extractSolanaAddress(coinDetail) {
    return coinDetail?.platforms?.solana || null;
  }

  /**
   * Check if a token is on Solana (has Solana contract address)
   */
  static isSolanaToken(coinDetail) {
    return !!this.extractSolanaAddress(coinDetail);
  }
}

export const coingeckoService = new CoingeckoService();
export { CoingeckoService };
export default coingeckoService;