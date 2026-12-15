# AnchorFeed

**Long-tail token safety radar on Solana**

> **🔗 LIVE APP: https://anchorfeed.github.io/anchorfeed/**

![AnchorFeed dashboard](docs/screenshot-dashboard.png)

> An **autonomous on-chain agent** continuously scans long-tail Solana tokens, scores them 0–100 on safety (higher = safer), and anchors every verdict on-chain via Devnet memo transactions — a self-driving radar with verifiable provenance.

---

## Elevator Pitch

Most "token scanners" only show price and volume. AnchorFeed adds **on-chain risk signals** — mint/freeze authority status, liquidity depth, pair age, FDV sanity — and writes the top-10 safest and bottom-10 riskiest tokens as **immutable memo transactions on Solana Devnet**. Judges and users can verify every scan's provenance via `/api/onchain-log`. No API keys, no paid services, runs in 30 seconds.

---

## Architecture Diagram (ASCII)

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                            ANCHORFEED ARCHITECTURE                          │
└─────────────────────────────────────────────────────────────────────────────┘

┌──────────────┐     ┌──────────────┐     ┌────────────────────────────────┐
│  COINGECKO   │     │  DEXSCREENER │     │      SOLANA RPC (MAINNET)      │
│  (PUBLIC)    │     │  (PUBLIC)    │     │  https://api.mainnet-beta...   │
│              │     │              │     │                                │
│ /search/     │     │ /latest/dex/ │     │ getParsedAccountInfo(mint)     │
│ trending     │     │ tokens/{addr}│     │ → mintAuthority, freezeAuthority│
│ /coins/{id}  │     │ → liquidity  │     │ getTokenSupply(mint)           │
│ /coins/      │     │   USD, FDV,  │     │ → supply, decimals             │
│ markets      │     │   volume,    │     │                                │
│ (solana-     │     │   txns,      │     │ Graceful degradation:          │
│  ecosystem)  │     │   pairAge    │     │ on failure → "unknown"         │
└──────┬───────┘     └──────┬───────┘     └──────────────┬─────────────────┘
       │                    │                            │
       └────────────────────┼────────────────────────────┘
                            ▼
                 ┌───────────────────────┐
                 │   SCANNER SERVICE     │
                 │  (Orchestrator)       │
                 │                       │
                 │ 1. Hybrid sourcing:   │
                 │    trending +         │
                 │    solana-ecosystem   │
                 │    fallback (<5)      │
                 │ 2. Enrich per token   │
                 │ 3. Score via Risk     │
                 │    Engine             │
                 └───────────┬───────────┘
                             │
              ┌──────────────┼──────────────┐
              ▼              ▼              ▼
       ┌────────────┐ ┌────────────┐ ┌────────────┐
       │  EXPRESS   │ │  IN-MEMORY │ │  SOLANA    │
       │  API       │ │  CACHE     │ │  DEVNET    │
       │            │ │  (TTL 60s) │ │  (MEMO TX) │
       │ GET /api/  │ │            │ │            │
       │   scored   │ │ Respects   │ │ Top-10 +   │
       │ GET /api/  │ │ Coingecko  │ │ Bottom-10  │
       │ onchain-   │ │ rate limit │ │ per scan   │
       │   log      │ │ (~3s/call) │ │            │
       └────────────┘ └────────────┘ └────────────┘
              │
              ▼
       ┌────────────┐
       │  STATIC    │
       │  DASHBOARD │
       │ (HTML/JS/  │
       │  CSS)      │
       │ Dark theme │
       │ Tables +   │
       │ Risk       │
       │ badges     │
       └────────────┘
```

---

## How Coingecko API Powers AnchorFeed

Coingecko is AnchorFeed's **knowledge and discovery layer** — two pipelines consume it:

### Pipeline A — Live market radar (DexScreener-first)
For the always-on scanning loop, AnchorFeed discovers *what is moving right now* via DexScreener's keyless discovery endpoints (token-profiles + token-boosts), because public datacenter IPs get aggressive Coingecko rate limits. Coingecko then **enriches** the radar: every mint whose Coingecko id is known through the persistent address book (below) inherits project-grade metadata (name, categories, social links) so the radar speaks Coingecko's vocabulary.

### Pipeline B — Knowledge sourcing & persistent address book
The classic Coingecko pipeline (kept as first-class legacy fallback and nightly sweeper):

| Endpoint | Purpose | Discipline |
|----------|---------|-----------|
| `GET /api/v3/search/trending` | Trend-discovery garnish (ids + momentum scores) | Once per sweep, 2s spacing |
| `GET /api/v3/coins/markets?vs_currency=usd&category=solana-ecosystem&per_page=25` | Volume-ranked Solana-ecosystem universe in ONE call | Once per sweep |
| `GET /api/v3/coins/{id}` | Full detail incl. `platforms.solana` mint address | **Spaced single-flight, ≤6 per sweep** |

**The persistent address book (`data/address-book.json`) is the key innovation:** every
successful id→mint resolution is written to disk and reused forever. Each token therefore
costs **one Coingecko call EVER**, after which market facts come from the single
`/coins/markets` call (prices, volumes, FDV) and live pair metrics from DexScreener batches.
This respects Coingecko's infrastructure (well inside rate limits even on shared IPs) while
keeping every dashboard refresh fast and complete.

All responses cached in-memory (TTL 60s) on top of the disk book.

---

## How AnchorFeed Uses Solana

AnchorFeed demonstrates **clear, verifiable Solana usage** in three ways:

### 1. On-Chain Risk Signals (Mainnet RPC)
Queries **public Solana RPC** (`https://api.mainnet-beta.solana.com`) for each token's mint:
- `getParsedAccountInfo(mint)` → `mintAuthority`, `freezeAuthority` (null = revoked = safer)
- `getTokenSupply(mint)` → circulating supply, decimals
- **Graceful degradation**: RPC timeout/failure → signals marked `"unknown"`, scoring continues with partial credit (10/20 for mint, 7/15 for freeze)

### 2. Devnet Memo Logging (Audit Trail)
Every scan writes **two memo transactions** to a Devnet wallet:
- **Top-10 safest** tokens (symbol + score)
- **Bottom-10 riskiest** tokens (symbol + score)
- Memo format: `AF:scan:<timestamp>:top:[{s:"SYM",sc:95},...]:bottom:[{s:"RUG",sc:12},...]`
- Keypair stored locally at `config/keypair.json` (generated on first run, **never a real funded key**)
- Lazy airdrop via `connection.requestAirdrop` (2 SOL) for tx fees

### 3. On-Chain Log API (Provenance)
`GET /api/onchain-log` fetches last N memo signatures from Devnet, parses memos, returns:
```json
[
  { "signature": "...", "timestamp": 1702567200000, "memo": "AF:scan:1702567200000:top:[...]:bottom:[...]" }
]
```
Displayed in dashboard via "View On-Chain Log" button — **judges can verify every scan independently on Devnet explorer**.

---

## Risk Engine — Weighted Score (0–100, Higher = Safer)

| Signal | Weight | Rationale |
|--------|--------|-----------|
| **Liquidity Depth (USD)** | 25% | Deep liquidity = harder to manipulate, easier exit |
| **Volume / Liquidity Ratio** | 20% | Healthy range 0.1–10; too low = dead, too high = wash trading |
| **Mint Authority Revoked** | 20% | Null = no new tokens can be minted (critical for trust) |
| **Freeze Authority Revoked** | 15% | Null = issuer cannot freeze user holdings |
| **Pair Age** | 10% | Older pairs survived more market cycles |
| **FDV / Liquidity Sanity** | 10% | Low ratio = valuation backed by real liquidity |

**Deterministic weights** in `src/config/index.js` — single config object, no magic numbers.

**Score bands → UI badges:**
- 80–100: 🟢 SAFE
- 60–79: 🟢 LOW RISK
- 40–59: 🟡 MEDIUM RISK
- 20–39: 🟠 HIGH RISK
- 0–19: 🔴 CRITICAL

Each token includes human-readable `reasons[]` array explaining every component.

---

## Quick Start

```bash
# 1. Clone / cd into repo
cd anchorfeed

# 2. Install deps (Node 18+)
npm install

# 3. Start server
npm start
# → Logs: "[AnchorFeed] Server listening on http://localhost:3000"

# 4. Open dashboard
open http://localhost:3000/

# 5. API endpoints
curl http://localhost:3000/api/scored
curl http://localhost:3000/api/onchain-log
curl http://localhost:3000/api/health
```

**Environment variables:**
- `PORT` — server port (default 3000)

---

## Project Structure

```
anchorfeed/
├── package.json
├── README.md
├── src/
│   ├── index.js                 # Express entry point
│   ├── config/
│   │   └── index.js             # All weights, thresholds, endpoints
│   ├── routes/
│   │   └── api.js               # GET /api/scored, /api/onchain-log, /api/health
│   ├── services/
│   │   ├── coingecko.js         # Trending, coin detail, solana-ecosystem markets
│   │   ├── dexscreener.js       # Liquidity, FDV, volume, pair age per mint
│   │   ├── solana.js            # Mainnet mint info + Devnet memo logging
│   │   └── scanner.js           # Orchestrates hybrid sourcing + enrichment + scoring
│   └── utils/
│       ├── cache.js             # In-memory TTL cache (60s default)
│       └── riskEngine.js        # Pure scoring functions + badge classifier
├── public/
│   └── index.html               # Dark dashboard (vanilla HTML/JS/CSS)
├── test/
│   └── riskEngine.test.js       # node:test suite (≥8 cases, edge cases)
└── config/
    └── keypair.json             # Devnet keypair (auto-generated, gitignored)
```

---

## Running Tests

```bash
npm test
# Runs node:test on test/riskEngine.test.js
# Covers all pure functions + integration calculateRiskScore
# Edge cases: zero liquidity, missing authorities, null pair age, unknown RPC
```

---

## Roadmap

- [ ] **Multi-chain**: Extend hybrid sourcing to Base, Arbitrum, Polygon via Coingecko categories
- [ ] **Historical tracking**: Store scan snapshots in SQLite for trend analysis
- [ ] **Alerting**: Webhook/email when token crosses risk threshold
- [ ] **Token program detection**: Identify Token-2022, metadata extensions
- [ ] **Community governance**: DAO-curated allow/deny lists anchored on-chain
- [ ] **Mobile PWA**: Installable dashboard with offline cache

---

## License

MIT — see [LICENSE](LICENSE) for details.

> No personal names, no corporate affiliations. Built for the hackathon.
---

## ☕ Support AnchorFeed

AnchorFeed is free and open source (MIT). If it saved you from a rugged token, consider a tip — it keeps the radar running:

| Chain | Address |
|---|---|
| Solana | `FXJ31gduS18pNG3aLQqsrsEwzWoAofpqeMFGsTst2nu6` |
| Base / EVM | `0x49723bC57B27d8d525B3fFdC551FeEAA6E93E820` |

*Wallets are self-custodied and hold only tips — never user funds.*
