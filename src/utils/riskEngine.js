/**
 * AnchorFeed Risk Engine
 * Pure functions for deterministic token scoring (0-100, higher = safer)
 * All weights and thresholds from CONFIG.riskWeights
 */

import CONFIG from "../config/index.js";

const { riskWeights, liquidityBands, volLiqBands, pairAgeBands, fdvLiqBands } = CONFIG;

/**
 * Score liquidity depth (0-25 points)
 */
export function scoreLiquidityDepth(liquidityUsd) {
  if (!liquidityUsd || liquidityUsd <= 0) return { score: 0, reason: "No liquidity data" };

  for (const band of liquidityBands) {
    if (liquidityUsd >= band.min && liquidityUsd < band.max) {
      return {
        score: band.score,
        reason: `Liquidity $${liquidityUsd.toLocaleString()} → ${band.score}/${riskWeights.liquidityDepth}`,
      };
    }
  }
  return { score: 0, reason: "Liquidity out of range" };
}

/**
 * Score volume/liquidity ratio (0-20 points)
 * Healthy range: 0.1-10 (active but not wash trading)
 */
export function scoreVolumeLiquidityRatio(volume24h, liquidityUsd) {
  if (!liquidityUsd || liquidityUsd <= 0) {
    return { score: 0, reason: "No liquidity for ratio calculation" };
  }
  const ratio = (volume24h || 0) / liquidityUsd;

  for (const band of volLiqBands) {
    if (ratio >= band.min && ratio < band.max) {
      return {
        score: band.score,
        reason: `Vol/Liq ratio ${ratio.toFixed(2)} → ${band.score}/${riskWeights.volumeLiquidityRatio}`,
      };
    }
  }
  return { score: 0, reason: `Vol/Liq ratio ${ratio.toFixed(2)} out of range` };
}

/**
 * Score mint authority status (0-20 points)
 * Revoked (null) = safer
 */
export function scoreMintAuthority(mintAuthority) {
  if (mintAuthority === "unknown") {
    return { score: 10, reason: "Mint authority unknown (RPC unavailable) → partial credit" };
  }
  if (mintAuthority === null) {
    return { score: riskWeights.mintAuthorityRevoked, reason: "Mint authority REVOKED (null) → max safety" };
  }
  return { score: 0, reason: `Mint authority ACTIVE (${mintAuthority}) → risk of inflation` };
}

/**
 * Score freeze authority status (0-15 points)
 * Revoked (null) = safer
 */
export function scoreFreezeAuthority(freezeAuthority) {
  if (freezeAuthority === "unknown") {
    return { score: 7, reason: "Freeze authority unknown (RPC unavailable) → partial credit" };
  }
  if (freezeAuthority === null) {
    return { score: riskWeights.freezeAuthorityRevoked, reason: "Freeze authority REVOKED (null) → max safety" };
  }
  return { score: 0, reason: `Freeze authority ACTIVE (${freezeAuthority}) → can freeze accounts` };
}

/**
 * Score pair age maturity (0-10 points)
 * Older pairs = more battle-tested
 */
export function scorePairAge(pairCreatedAt) {
  if (!pairCreatedAt) {
    return { score: 0, reason: "Pair creation date unknown" };
  }
  const ageDays = (Date.now() - pairCreatedAt) / (1000 * 60 * 60 * 24);

  for (const band of pairAgeBands) {
    if (ageDays >= band.min && ageDays < band.max) {
      return {
        score: band.score,
        reason: `Pair age ${Math.floor(ageDays)} days → ${band.score}/${riskWeights.pairAge}`,
      };
    }
  }
  return { score: 0, reason: "Pair age out of range" };
}

/**
 * Score FDV vs Liquidity sanity (0-10 points)
 * Lower FDV/Liquidity = more liquidity backing valuation = safer
 */
export function scoreFdvSanity(fdv, liquidityUsd) {
  if (!fdv || fdv <= 0 || !liquidityUsd || liquidityUsd <= 0) {
    return { score: 0, reason: "Insufficient data for FDV/Liquidity ratio" };
  }
  const ratio = fdv / liquidityUsd;

  for (const band of fdvLiqBands) {
    if (ratio >= band.min && ratio < band.max) {
      return {
        score: band.score,
        reason: `FDV/Liq ratio ${ratio.toFixed(1)} → ${band.score}/${riskWeights.fdvSanity}`,
      };
    }
  }
  return { score: 0, reason: `FDV/Liq ratio ${ratio.toFixed(1)} out of range` };
}

/**
 * Main risk scoring function
 * Input: token data with all required fields
 * Output: { score: 0-100, reasons: string[], breakdown: object }
 */
export function calculateRiskScore(token) {
  const {
    liquidityUsd = 0,
    volume24h = 0,
    mintAuthority = "unknown",
    freezeAuthority = "unknown",
    pairCreatedAt = null,
    fdv = 0,
  } = token;

  const breakdown = {
    liquidityDepth: scoreLiquidityDepth(liquidityUsd),
    volumeLiquidityRatio: scoreVolumeLiquidityRatio(volume24h, liquidityUsd),
    mintAuthorityRevoked: scoreMintAuthority(mintAuthority),
    freezeAuthorityRevoked: scoreFreezeAuthority(freezeAuthority),
    pairAge: scorePairAge(pairCreatedAt),
    fdvSanity: scoreFdvSanity(fdv, liquidityUsd),
  };

  const totalScore = Object.entries(breakdown).reduce((sum, [key, result]) => {
    return sum + result.score;
  }, 0);

  // Clamp to 0-100
  const finalScore = Math.max(0, Math.min(100, Math.round(totalScore)));

  const reasons = Object.values(breakdown).map((r) => r.reason);

  return {
    score: finalScore,
    reasons,
    breakdown,
  };
}

/**
 * Risk badge classification for UI
 */
export function getRiskBadge(score) {
  if (score >= 80) return { label: "SAFE", class: "badge-safe", color: "#22c55e" };
  if (score >= 60) return { label: "LOW RISK", class: "badge-low", color: "#84cc16" };
  if (score >= 40) return { label: "MEDIUM RISK", class: "badge-medium", color: "#eab308" };
  if (score >= 20) return { label: "HIGH RISK", class: "badge-high", color: "#f97316" };
  return { label: "CRITICAL", class: "badge-critical", color: "#ef4444" };
}

export default {
  calculateRiskScore,
  scoreLiquidityDepth,
  scoreVolumeLiquidityRatio,
  scoreMintAuthority,
  scoreFreezeAuthority,
  scorePairAge,
  scoreFdvSanity,
  getRiskBadge,
};