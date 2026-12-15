# AnchorFeed as an Autonomous Agent (AI-Agents track)

## The agent loop

AnchorFeed is not a dashboard with a cron job bolted on — the scan cycle **is** the agent:

```
        ┌──────────────────────────────────────────────────────┐
        │                                                      │
        ▼                                                      │
  [ PERCEIVE ]        DexScreener discovery (profiles+boosts)  │
        │             + Coingecko knowledge layer                  │
        ▼                                                      │
  [ DELIBERATE ]      Risk engine: 6 weighted signals,         │
        │             deterministic scoring, reasons[]            │
        ▼                                                      │
  [ COMMIT ]          Top/bottom-10 verdicts signed into       │
        │             Solana Devnet memo transactions             │
        ▼                                                      │
  [ REPORT ]          /api/scored + /api/onchain-log + UI      │
        │                                                      │
        └──────────────────────────────────────────────────────┘
```

1. **Perceive** — every cycle the agent pulls a fresh token universe (keyless
   discovery feeds) plus Solana mainnet mint introspection, then reconciles it
   against its persistent Coingecko address book.
2. **Deliberate** — a pure-function risk engine assigns a deterministic score
   with a human-readable reasons trail (auditable, unit-tested).
3. **Commit** — verdicts are written on-chain as memo transactions: the agent
   does not just *say*, it *anchors*. Anyone can verify a scan independently.
4. **Report** — machine JSON and human dashboard from the same scored corpus.

## Why this is an agent, not a script

- **Persistent state**: the address book and scan corpus persist across restarts;
  behavior adapts as the book grows (fewer external calls, richer judgments).
- **Verifiable commitments**: each cycle ends with an irreversible on-chain
  action tied to the agent's devnet identity, not merely an HTTP response.
- **Graceful autonomy**: unreachable upstreams degrade per-signal ("unknown"),
  never crash the loop; the agent acts on the best available picture.
- **Roadmap autonomy upgrades** (see README): alerting thresholds that trigger
  on-chain flags, ML-assisted wash-trade detection feeding the deliberation
  stage, multi-chain perception.
