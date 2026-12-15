/**
 * AnchorFeed Configuration
 * All weights and thresholds are deterministic and documented in README.md
 * Higher score = safer token (0-100 scale)
 */

export const CONFIG = {
  // Server
  port: process.env.PORT || 3000,

  // Cache TTL in milliseconds (≥60s as required)
  cache: {
    ttlMs: 60_000,
  },

  // Coingecko API (public, no key required)
  coingecko: {
    baseUrl: "https://api.coingecko.com/api/v3",
    // Rate limit: ~10-30 calls/min → we space requests
    rateLimitMs: 3000,
    endpoints: {
      trending: "/search/trending",
      coinDetail: (id) => `/coins/${id}`,
      solanaEcosystem: "/coins/markets",
    },
    marketsParams: {
      vs_currency: "usd",
      category: "solana-ecosystem",
      per_page: 25,
      order: "volume_desc",
    },
    // Fallback list of known Solana ecosystem token IDs (coingecko IDs)
    // Used when API rate limiting prevents normal discovery
    knownSolanaTokens: [
      "solana",
      "usd-coin",
      "tether",
      "wrapped-solana",
      "wrapped-bitcoin",
      "jupiter-exchange-solana",
      "raydium",
      "orca",
      "marinade",
      "jito-sol",
      "drift-protocol",
      "jupiter-perps",
      "kamino-finance",
      "marginfi",
      "solend",
      "bonfida",
      "serum",
      "oxygen",
      "step-finance",
      "apricot-finance",
      "tulip-protocol",
      "francium",
      "solfarm",
      "cropper-finance",
      "port-finance",
      "hubbles",
      "psy-options",
      "friktion",
      "zeta-chain",
      "phantom",
      "backpack",
    ],
  },

  // DexScreener API (public, no key required)
  dexscreener: {
    baseUrl: "https://api.dexscreener.com/latest/dex",
    tokenEndpoint: (address) => `/tokens/${address}`,
  },

  // Solana RPC (public endpoint, graceful degradation)
  solana: {
    rpcUrl: process.env.SOLANA_RPC_URL || "https://mufinella-zpvtcv-fast-mainnet.helius-rpc.com",
    devnetRpcUrl: "https://api.devnet.solana.com",
    requestTimeoutMs: 5000,
    // Keypair for devnet memo logging (stored in config/keypair.json, never committed with real funds)
    keypairPath: "./config/keypair.json",
    airdropAmountLamports: 2_000_000_000, // 2 SOL for memo tx fees
  },

  // Risk Engine Weights (sum = 100)
  // Rationale documented in README.md
  riskWeights: {
    liquidityDepth: 25,      // USD liquidity depth bands
    volumeLiquidityRatio: 20, // Volume / Liquidity ratio health
    mintAuthorityRevoked: 20, // Mint authority null = safer
    freezeAuthorityRevoked: 15, // Freeze authority null = safer
    pairAge: 10,             // Pair age maturity
    fdvSanity: 10,           // FDV vs Liquidity sanity check
  },

  // Liquidity depth bands (USD) → score contribution (0-25)
  liquidityBands: [
    { min: 0, max: 10_000, score: 0 },
    { min: 10_000, max: 50_000, score: 5 },
    { min: 50_000, max: 100_000, score: 10 },
    { min: 100_000, max: 500_000, score: 15 },
    { min: 500_000, max: 1_000_000, score: 20 },
    { min: 1_000_000, max: Infinity, score: 25 },
  ],

  // Volume/Liquidity ratio bands → score contribution (0-20)
  // Healthy: 0.1-10 (active but not wash trading)
  volLiqBands: [
    { min: 0, max: 0.01, score: 0 },      // Dead market
    { min: 0.01, max: 0.1, score: 5 },    // Very illiquid
    { min: 0.1, max: 1, score: 15 },      // Healthy range
    { min: 1, max: 10, score: 20 },       // Very active
    { min: 10, max: 100, score: 10 },     // Potentially inflated
    { min: 100, max: Infinity, score: 0 }, // Wash trading suspect
  ],

  // Pair age bands (days) → score contribution (0-10)
  pairAgeBands: [
    { min: 0, max: 7, score: 0 },       // < 1 week
    { min: 7, max: 30, score: 3 },      // 1-4 weeks
    { min: 30, max: 90, score: 6 },     // 1-3 months
    { min: 90, max: 365, score: 8 },    // 3-12 months
    { min: 365, max: Infinity, score: 10 }, // > 1 year
  ],

  // FDV / Liquidity ratio bands → score contribution (0-10)
  // Lower ratio = more liquidity backing the valuation = safer
  fdvLiqBands: [
    { min: 0, max: 10, score: 10 },      // Very well backed
    { min: 10, max: 50, score: 7 },      // Well backed
    { min: 50, max: 200, score: 4 },     // Moderately backed
    { min: 200, max: 1000, score: 2 },   // Thinly backed
    { min: 1000, max: Infinity, score: 0 }, // Extremely thin
  ],

  // Scoring thresholds
  scoring: {
    maxScore: 100,
    minScore: 0,
  },

  // On-chain logging
  onchain: {
    memoPrefix: "AF:", // AnchorFeed memo prefix
    topN: 10,
    bottomN: 10,
    fetchLimit: 50, // Max signatures to fetch for /api/onchain-log
  },
};

export default CONFIG;