"use strict";

/**
 * Race condition test — requires Grape running:
 *   grape --dp 20001 --aph 30001 --bn '127.0.0.1:20002'
 *   grape --dp 20002 --aph 40001 --bn '127.0.0.1:20001'
 *
 * Scenario:
 *   PeerA places a resting buy  qty:10 @100
 *   PeerB and PeerC simultaneously submit sell qty:10 @100
 *
 * Expected (with lock):
 *   Only one sell matches the buy → 0 bids, 1 ask (qty:10) across all peers
 *
 * Expected (without lock / bug):
 *   Both sells match the same buy → buy double-filled, books diverge
 */

const Client = require("./OrderBookClient");

process.on("uncaughtException", (err) =>
  console.error("Uncaught:", err.message),
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function assert(label, condition) {
  console.log(`  ${condition ? "PASS" : "FAIL"} — ${label}`);
  return condition;
}

async function run() {
  console.log("=== Race Condition Test ===\n");

  const peerA = new Client();
  const peerB = new Client();
  const peerC = new Client();

  console.log(`PeerA [${peerA.shortId}] on port ${peerA.port}`);
  console.log(`PeerB [${peerB.shortId}] on port ${peerB.port}`);
  console.log(`PeerC [${peerC.shortId}] on port ${peerC.port}`);

  // Wait for all peers to announce and discover each other
  console.log("\nWaiting for peer discovery...");
  await sleep(5000);

  // Step 1: PeerA places a resting buy order
  console.log("\n--- Step 1: PeerA places resting buy qty:10 @100 ---");
  await peerA.submitOrder("buy", 100, 10);

  // Let the buy propagate to all peers before the race
  await sleep(1000);

  // Step 2: PeerB and PeerC race to sell against PeerA's buy simultaneously
  console.log("\n--- Step 2: PeerB and PeerC simultaneously sell qty:10 @100 ---");
  await Promise.all([
    peerB.submitOrder("sell", 100, 10),
    peerC.submitOrder("sell", 100, 10),
  ]);

  // Wait for fills and order broadcasts to propagate
  await sleep(2000);

  // Results
  console.log("\n=== Book State ===");
  console.log(
    `PeerA — bids: ${peerA.book.bids.length}  asks: ${peerA.book.asks.length}`,
  );
  console.log(
    `PeerB — bids: ${peerB.book.bids.length}  asks: ${peerB.book.asks.length}`,
  );
  console.log(
    `PeerC — bids: ${peerC.book.bids.length}  asks: ${peerC.book.asks.length}`,
  );

  console.log("\n=== Assertions ===");
  const results = [
    assert(
      "PeerA: buy fully matched — 0 bids",
      peerA.book.bids.length === 0,
    ),
    assert(
      "PeerA: exactly one unmatched sell resting — 1 ask",
      peerA.book.asks.length === 1,
    ),
    assert(
      "PeerA: resting ask has full qty:10 (no partial double-fill)",
      peerA.book.asks[0]?.quantity === 10,
    ),
    assert(
      "PeerB: 0 bids, 1 ask",
      peerB.book.bids.length === 0 && peerB.book.asks.length === 1,
    ),
    assert(
      "PeerC: 0 bids, 1 ask",
      peerC.book.bids.length === 0 && peerC.book.asks.length === 1,
    ),
    assert(
      "All peers agree on same ask order id",
      peerA.book.asks[0]?.id === peerB.book.asks[0]?.id &&
        peerB.book.asks[0]?.id === peerC.book.asks[0]?.id,
    ),
  ];

  console.log(
    `\n${results.every(Boolean) ? "All tests passed" : "Some tests FAILED"}`,
  );

  peerA.stop();
  peerB.stop();
  peerC.stop();
  process.exit(results.every(Boolean) ? 0 : 1);
}

run().catch((err) => {
  console.error("Test error:", err.message);
  process.exit(1);
});
