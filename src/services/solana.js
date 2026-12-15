/**
 * Solana On-Chain Service
 * Public RPC (https://api.mainnet-beta.solana.com) with graceful degradation
 * Devnet memo logging for audit trail
 */

import {
  Connection,
  PublicKey,
  Keypair,
  Transaction,
  SystemProgram,
  sendAndConfirmTransaction,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import fs from "fs/promises";
import path from "path";
import CONFIG from "../config/index.js";

const { solana } = CONFIG;

class SolanaService {
  constructor() {
    this.mainnetConnection = new Connection(solana.rpcUrl, {
      commitment: "confirmed",
      confirmTransactionInitialTimeout: solana.requestTimeoutMs,
    });
    this.devnetConnection = new Connection(solana.devnetRpcUrl, {
      commitment: "confirmed",
      confirmTransactionInitialTimeout: solana.requestTimeoutMs,
    });
    this.keypair = null;
    this._keypairLoaded = false;
  }

  /**
   * Load or generate devnet keypair for memo logging
   * Never embeds real funded keys - uses airdrop lazily
   */
  async _loadKeypair() {
    if (this._keypairLoaded) return this.keypair;
    this._keypairLoaded = true;

    const keypairPath = path.resolve(solana.keypairPath);
    try {
      const data = await fs.readFile(keypairPath, "utf-8");
      const secret = JSON.parse(data);
      this.keypair = Keypair.fromSecretKey(new Uint8Array(secret));
    } catch {
      // Generate new keypair for devnet
      this.keypair = Keypair.generate();
      await fs.mkdir(path.dirname(keypairPath), { recursive: true });
      await fs.writeFile(
        keypairPath,
        JSON.stringify(Array.from(this.keypair.secretKey))
      );
    }
    return this.keypair;
  }

  /**
   * Ensure devnet account has SOL for transaction fees via airdrop
   */
  async _ensureFunded() {
    const keypair = await this._loadKeypair();
    const balance = await this.devnetConnection.getBalance(keypair.publicKey);
    if (balance < 0.5 * LAMPORTS_PER_SOL) {
      try {
        const sig = await this.devnetConnection.requestAirdrop(
          keypair.publicKey,
          solana.airdropAmountLamports
        );
        await this.devnetConnection.confirmTransaction(sig, "confirmed");
      } catch (e) {
        console.warn("Devnet airdrop failed:", e.message);
      }
    }
  }

  /**
   * Get mint authority and freeze authority for a token mint
   * Returns { mintAuthority: string|null, freezeAuthority: string|null, supply: number, error?: string }
   * Graceful degradation: on RPC failure, returns { mintAuthority: 'unknown', freezeAuthority: 'unknown', supply: 0, error: '...' }
   */
  async getMintInfo(mintAddress) {
    try {
      const pubkey = new PublicKey(mintAddress);

      // Fetch mint account info (parsed)
      const accountInfo = await this.mainnetConnection.getParsedAccountInfo(pubkey);

      if (!accountInfo.value) {
        return {
          mintAuthority: "unknown",
          freezeAuthority: "unknown",
          supply: 0,
          error: "Account not found",
        };
      }

      const data = accountInfo.value.data;
      if (!data || data.program !== "spl-token") {
        return {
          mintAuthority: "unknown",
          freezeAuthority: "unknown",
          supply: 0,
          error: "Not an SPL token mint",
        };
      }

      const parsed = data.parsed.info;
      const mintAuthority = parsed.mintAuthority || null;
      const freezeAuthority = parsed.freezeAuthority || null;

      // Get token supply
      let supply = 0;
      try {
        const supplyResp = await this.mainnetConnection.getTokenSupply(pubkey);
        supply = Number(supplyResp.value.uiAmount || 0);
      } catch {
        supply = 0;
      }

      return {
        mintAuthority,
        freezeAuthority,
        supply,
        decimals: parsed.decimals || 0,
      };
    } catch (e) {
      // Graceful degradation - mark as unknown, continue scoring
      return {
        mintAuthority: "unknown",
        freezeAuthority: "unknown",
        supply: 0,
        error: e.message,
      };
    }
  }

  /**
   * Write memo transaction to devnet with top/bottom tokens
   * Memo format: "AF:scan:<timestamp>:top:[{symbol,score},...]:bottom:[{symbol,score},...]"
   */
  async logScanResults(topTokens, bottomTokens) {
    try {
      await this._ensureFunded();
      const keypair = await this._loadKeypair();

      const timestamp = Date.now();
      const topData = topTokens.map((t) => ({ s: t.symbol, sc: t.score }));
      const bottomData = bottomTokens.map((t) => ({ s: t.symbol, sc: t.score }));

      const memo = `${solana.memoPrefix}scan:${timestamp}:top:${JSON.stringify(topData)}:bottom:${JSON.stringify(bottomData)}`;

      const transaction = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: keypair.publicKey,
          toPubkey: keypair.publicKey, // Self-transfer with memo
          lamports: 0,
        })
      );

      // Add memo instruction
      const { MemoProgram } = await import("@solana/web3.js");
      transaction.add(MemoProgram.newMemo({ memo, signer: keypair.publicKey }));

      const signature = await sendAndConfirmTransaction(
        this.devnetConnection,
        transaction,
        [keypair],
        { commitment: "confirmed" }
      );

      return { signature, memo };
    } catch (e) {
      console.warn("Failed to log scan to devnet:", e.message);
      return { error: e.message };
    }
  }

  /**
   * Fetch recent memo transactions from devnet for audit trail
   * Returns last N signatures with parsed memos
   */
  async fetchOnchainLog(limit = CONFIG.onchain.fetchLimit) {
    try {
      const keypair = await this._loadKeypair();
      const signatures = await this.devnetConnection.getSignaturesForAddress(
        keypair.publicKey,
        { limit }
      );

      const results = [];
      for (const sigInfo of signatures) {
        try {
          const tx = await this.devnetConnection.getParsedTransaction(sigInfo.signature, {
            maxSupportedTransactionVersion: 0,
          });
          if (tx && tx.meta && tx.meta.logMessages) {
            for (const log of tx.meta.logMessages) {
              if (log.startsWith("Program log: " + solana.memoPrefix) || log.includes(solana.memoPrefix)) {
                const memo = log.includes(solana.memoPrefix)
                  ? log.substring(log.indexOf(solana.memoPrefix))
                  : log;
                results.push({
                  signature: sigInfo.signature,
                  timestamp: sigInfo.blockTime ? sigInfo.blockTime * 1000 : null,
                  memo,
                });
                break;
              }
            }
          }
        } catch {
          // Skip failed tx fetches
        }
      }
      return results;
    } catch (e) {
      console.warn("Failed to fetch onchain log:", e.message);
      return [];
    }
  }
}

export const solanaService = new SolanaService();
export default solanaService;