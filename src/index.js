/**
 * AnchorFeed - Main Entry Point
 * Express server with static dashboard and API routes
 */

import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import apiRouter from "./routes/api.js";
import scannerService from "./services/scanner.js";
import CONFIG from "./config/index.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = CONFIG.port;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static files (dashboard)
app.use(express.static(path.join(__dirname, "../public")));

// API routes
app.use("/api", apiRouter);

// Dashboard route - serves index.html
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "../public/index.html"));
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Error handler
app.use((err, req, res, next) => {
  console.error("[Server] Error:", err);
  res.status(500).json({ error: "Internal server error" });
});

// Start server
const server = app.listen(PORT, () => {
  console.log(`[AnchorFeed] Server listening on http://localhost:${PORT}`);
  console.log(`[AnchorFeed] Dashboard: http://localhost:${PORT}/`);
  console.log(`[AnchorFeed] API: http://localhost:${PORT}/api/scored`);

  // Initial background scan (non-blocking)
  scannerService.scan().catch((e) => {
    console.warn("[AnchorFeed] Initial scan failed:", e.message);
  });
});

// Graceful shutdown
process.on("SIGTERM", () => {
  console.log("[AnchorFeed] SIGTERM received, shutting down...");
  server.close(() => process.exit(0));
});

process.on("SIGINT", () => {
  console.log("[AnchorFeed] SIGINT received, shutting down...");
  server.close(() => process.exit(0));
});

export default app;