/**
 * Risk Engine Tests
 * Pure function tests for deterministic scoring (node:test)
 * ≥8 cases including edge cases: zero liquidity, missing authority data
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  calculateRiskScore,
  scoreLiquidityDepth,
  scoreVolumeLiquidityRatio,
  scoreMintAuthority,
  scoreFreezeAuthority,
  scorePairAge,
  scoreFdvSanity,
  getRiskBadge,
} from "../src/utils/riskEngine.js";

describe("Risk Engine - Pure Functions", () => {
  // ===== scoreLiquidityDepth =====
  test("scoreLiquidityDepth: zero liquidity returns 0", () => {
    const result = scoreLiquidityDepth(0);
    assert.equal(result.score, 0);
    assert.match(result.reason, /No liquidity/);
  });

  test("scoreLiquidityDepth: $5k returns 0 (below first band)", () => {
    const result = scoreLiquidityDepth(5000);
    assert.equal(result.score, 0);
  });

  test("scoreLiquidityDepth: $25k returns 5", () => {
    const result = scoreLiquidityDepth(25000);
    assert.equal(result.score, 5);
  });

  test("scoreLiquidityDepth: $75k returns 10", () => {
    const result = scoreLiquidityDepth(75000);
    assert.equal(result.score, 10);
  });

  test("scoreLiquidityDepth: $500k returns 20", () => {
    const result = scoreLiquidityDepth(500000);
    assert.equal(result.score, 20);
  });

  test("scoreLiquidityDepth: $2M returns 25 (max)", () => {
    const result = scoreLiquidityDepth(2_000_000);
    assert.equal(result.score, 25);
  });

  // ===== scoreVolumeLiquidityRatio =====
  test("scoreVolumeLiquidityRatio: zero liquidity returns 0", () => {
    const result = scoreVolumeLiquidityRatio(10000, 0);
    assert.equal(result.score, 0);
    assert.match(result.reason, /No liquidity/);
  });

  test("scoreVolumeLiquidityRatio: ratio 0.005 (dead) returns 0", () => {
    const result = scoreVolumeLiquidityRatio(500, 100000);
    assert.equal(result.score, 0);
  });

  test("scoreVolumeLiquidityRatio: ratio 0.05 (very illiquid) returns 5", () => {
    const result = scoreVolumeLiquidityRatio(5000, 100000);
    assert.equal(result.score, 5);
  });

  test("scoreVolumeLiquidityRatio: ratio 0.5 (healthy) returns 15", () => {
    const result = scoreVolumeLiquidityRatio(50000, 100000);
    assert.equal(result.score, 15);
  });

  test("scoreVolumeLiquidityRatio: ratio 5 (very active) returns 20 (max)", () => {
    const result = scoreVolumeLiquidityRatio(500000, 100000);
    assert.equal(result.score, 20);
  });

  test("scoreVolumeLiquidityRatio: ratio 50 (inflated) returns 10", () => {
    const result = scoreVolumeLiquidityRatio(5_000_000, 100000);
    assert.equal(result.score, 10);
  });

  test("scoreVolumeLiquidityRatio: ratio 200 (wash trading suspect) returns 0", () => {
    const result = scoreVolumeLiquidityRatio(20_000_000, 100000);
    assert.equal(result.score, 0);
  });

  // ===== scoreMintAuthority =====
  test("scoreMintAuthority: null (revoked) returns 20 (max)", () => {
    const result = scoreMintAuthority(null);
    assert.equal(result.score, 20);
    assert.match(result.reason, /REVOKED/);
  });

  test("scoreMintAuthority: active address returns 0", () => {
    const result = scoreMintAuthority("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU");
    assert.equal(result.score, 0);
    assert.match(result.reason, /ACTIVE/);
  });

  test("scoreMintAuthority: unknown (RPC failure) returns 10 (partial)", () => {
    const result = scoreMintAuthority("unknown");
    assert.equal(result.score, 10);
    assert.match(result.reason, /unknown/);
  });

  // ===== scoreFreezeAuthority =====
  test("scoreFreezeAuthority: null (revoked) returns 15 (max)", () => {
    const result = scoreFreezeAuthority(null);
    assert.equal(result.score, 15);
    assert.match(result.reason, /REVOKED/);
  });

  test("scoreFreezeAuthority: active address returns 0", () => {
    const result = scoreFreezeAuthority("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU");
    assert.equal(result.score, 0);
    assert.match(result.reason, /ACTIVE/);
  });

  test("scoreFreezeAuthority: unknown (RPC failure) returns 7 (partial)", () => {
    const result = scoreFreezeAuthority("unknown");
    assert.equal(result.score, 7);
    assert.match(result.reason, /unknown/);
  });

  // ===== scorePairAge =====
  test("scorePairAge: null returns 0", () => {
    const result = scorePairAge(null);
    assert.equal(result.score, 0);
    assert.match(result.reason, /unknown/);
  });

  test("scorePairAge: 3 days returns 0", () => {
    const threeDaysAgo = Date.now() - 3 * 24 * 60 * 60 * 1000;
    const result = scorePairAge(threeDaysAgo);
    assert.equal(result.score, 0);
  });

  test("scorePairAge: 14 days returns 3", () => {
    const twoWeeksAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;
    const result = scorePairAge(twoWeeksAgo);
    assert.equal(result.score, 3);
  });

  test("scorePairAge: 60 days returns 6", () => {
    const twoMonthsAgo = Date.now() - 60 * 24 * 60 * 60 * 1000;
    const result = scorePairAge(twoMonthsAgo);
    assert.equal(result.score, 6);
  });

  test("scorePairAge: 200 days returns 8", () => {
    const result = scorePairAge(Date.now() - 200 * 24 * 60 * 60 * 1000);
    assert.equal(result.score, 8);
  });

  test("scorePairAge: 500 days returns 10 (max)", () => {
    const result = scorePairAge(Date.now() - 500 * 24 * 60 * 60 * 1000);
    assert.equal(result.score, 10);
  });

  // ===== scoreFdvSanity =====
  test("scoreFdvSanity: zero fdv or liquidity returns 0", () => {
    assert.equal(scoreFdvSanity(0, 100000).score, 0);
    assert.equal(scoreFdvSanity(1000000, 0).score, 0);
    assert.equal(scoreFdvSanity(0, 0).score, 0);
  });

  test("scoreFdvSanity: ratio 5 (well backed) returns 10 (max)", () => {
    const result = scoreFdvSanity(500000, 100000);
    assert.equal(result.score, 10);
  });

  test("scoreFdvSanity: ratio 25 (moderately backed) returns 7", () => {
    const result = scoreFdvSanity(2_500_000, 100000);
    assert.equal(result.score, 7);
  });

  test("scoreFdvSanity: ratio 100 (thinly backed) returns 4", () => {
    const result = scoreFdvSanity(10_000_000, 100000);
    assert.equal(result.score, 4);
  });

  test("scoreFdvSanity: ratio 500 (very thin) returns 2", () => {
    const result = scoreFdvSanity(50_000_000, 100000);
    assert.equal(result.score, 2);
  });

  test("scoreFdvSanity: ratio 2000 (extremely thin) returns 0", () => {
    const result = scoreFdvSanity(200_000_000, 100000);
    assert.equal(result.score, 0);
  });

  // ===== calculateRiskScore (integration) =====
  test("calculateRiskScore: perfect token scores 100", () => {
    const token = {
      liquidityUsd: 2_000_000,
      volume24h: 5_000_000, // ratio 2.5 → band 1-10 = 20
      mintAuthority: null,
      freezeAuthority: null,
      pairCreatedAt: Date.now() - 500 * 24 * 60 * 60 * 1000, // 500 days
      fdv: 5_000_000, // ratio 2.5 → band 0-10 = 10
    };
    const result = calculateRiskScore(token);
    assert.equal(result.score, 100);
    assert.equal(result.reasons.length, 6);
  });

  test("calculateRiskScore: worst token scores 0", () => {
    const token = {
      liquidityUsd: 0,
      volume24h: 0,
      mintAuthority: "active",
      freezeAuthority: "active",
      pairCreatedAt: Date.now() - 3 * 24 * 60 * 60 * 1000, // 3 days
      fdv: 100_000_000,
    };
    const result = calculateRiskScore(token);
    assert.equal(result.score, 0);
  });

  test("calculateRiskScore: unknown authorities (RPC failure) gives partial credit", () => {
    const token = {
      liquidityUsd: 100_000,
      volume24h: 50_000,
      mintAuthority: "unknown",
      freezeAuthority: "unknown",
      pairCreatedAt: Date.now() - 100 * 24 * 60 * 60 * 1000,
      fdv: 1_000_000,
    };
    const result = calculateRiskScore(token);
    // liquidity:10, vol/liq:15, mint:10, freeze:7, age:8, fdv:7 = 57
    assert.ok(result.score >= 50 && result.score <= 65);
    assert.ok(result.reasons.some(r => r.includes("unknown")));
  });

  test("calculateRiskScore: missing pairCreatedAt handles gracefully", () => {
    const token = {
      liquidityUsd: 100_000,
      volume24h: 50_000,
      mintAuthority: null,
      freezeAuthority: null,
      pairCreatedAt: null,
      fdv: 1_000_000,
    };
    const result = calculateRiskScore(token);
    // liquidity:10, vol/liq:15, mint:20, freeze:15, age:0, fdv:7 = 67
    assert.ok(result.score >= 60 && result.score <= 75);
  });

  test("calculateRiskScore: returns breakdown with all components", () => {
    const token = {
      liquidityUsd: 100_000,
      volume24h: 50_000,
      mintAuthority: null,
      freezeAuthority: null,
      pairCreatedAt: Date.now() - 100 * 24 * 60 * 60 * 1000,
      fdv: 1_000_000,
    };
    const result = calculateRiskScore(token);
    assert.ok(result.breakdown);
    assert.ok(result.breakdown.liquidityDepth);
    assert.ok(result.breakdown.volumeLiquidityRatio);
    assert.ok(result.breakdown.mintAuthorityRevoked);
    assert.ok(result.breakdown.freezeAuthorityRevoked);
    assert.ok(result.breakdown.pairAge);
    assert.ok(result.breakdown.fdvSanity);
  });

  // ===== getRiskBadge =====
  test("getRiskBadge: 90 returns SAFE", () => {
    const badge = getRiskBadge(90);
    assert.equal(badge.label, "SAFE");
    assert.equal(badge.class, "badge-safe");
  });

  test("getRiskBadge: 70 returns LOW RISK", () => {
    const badge = getRiskBadge(70);
    assert.equal(badge.label, "LOW RISK");
  });

  test("getRiskBadge: 50 returns MEDIUM RISK", () => {
    const badge = getRiskBadge(50);
    assert.equal(badge.label, "MEDIUM RISK");
  });

  test("getRiskBadge: 30 returns HIGH RISK", () => {
    const badge = getRiskBadge(30);
    assert.equal(badge.label, "HIGH RISK");
  });

  test("getRiskBadge: 10 returns CRITICAL", () => {
    const badge = getRiskBadge(10);
    assert.equal(badge.label, "CRITICAL");
  });
});