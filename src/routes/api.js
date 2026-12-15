/**
 * API Routes for AnchorFeed
 */

import { Router } from "express";
import scannerService from "../services/scanner.js";
import solanaService from "../services/solana.js";
import CONFIG from "../config/index.js";

const router = Router();

/**
 * GET /api/scored
 * Returns JSON array of scored tokens (safest first)
 * Returns cached results immediately, triggers background refresh if stale
 */
router.get("/scored", async (req, res) => {
  try {
    // Always return cached results immediately (or empty array)
    let results = scannerService.getLastResults();

    // Trigger background scan if no results or stale (>5 min)
    const lastScanTime = scannerService.getLastScanTime();
    const isStale = !lastScanTime || Date.now() - lastScanTime > 5 * 60 * 1000;

    if (isStale || results.length === 0) {
      // Fire-and-forget background scan
      scannerService.scan().catch((e) =>
        console.error("[API] Background scan failed:", e.message)
      );
    }

    // Return minimal fields for API consumers
    const apiResponse = results.map((t) => ({
      symbol: t.symbol,
      name: t.name,
      coingeckoId: t.coingeckoId,
      solanaAddress: t.solanaAddress,
      priceUsd: t.priceUsd,
      score: t.score,
      badge: t.badge,
      reasons: t.reasons,
      liquidityUsd: t.liquidityUsd,
      volume24h: t.volume24h,
      fdv: t.fdv,
      mintAuthority: t.mintAuthority,
      freezeAuthority: t.freezeAuthority,
      pairAgeDays: t.pairCreatedAt ? Math.floor((Date.now() - t.pairCreatedAt) / (1000 * 60 * 60 * 24)) : null,
    }));

    res.json(apiResponse);
  } catch (e) {
    console.error("[API] /scored error:", e);
    res.status(500).json({ error: "Scan failed", message: e.message });
  }
});

/**
 * GET /api/onchain-log
 * Returns last N memo signatures from devnet for audit trail
 */
router.get("/onchain-log", async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || CONFIG.onchain.fetchLimit, 100);
    const logs = await solanaService.fetchOnchainLog(limit);
    res.json(logs);
  } catch (e) {
    console.error("[API] /onchain-log error:", e);
    res.status(500).json({ error: "Failed to fetch onchain log", message: e.message });
  }
});

/**
 * GET /api/health
 * Health check endpoint
 */
router.get("/health", (req, res) => {
  res.json({
    status: "ok",
    timestamp: Date.now(),
    lastScan: scannerService.getLastScanTime(),
  });
});

export default router;