"use strict";

/**
 * Leader election test — requires Grape running:
 *   grape --dp 20001 --aph 30001 --bn '127.0.0.1:20002'
 *   grape --dp 20002 --aph 40001 --bn '127.0.0.1:20001'
 *
 * Test 1 — Leader election:
 *   Three peers start up, discover each other via heartbeat.
 *   All peers must agree on the same leader (lowest peerId).
 *
 * Test 2 — Leader failover:
 *   The current leader is stopped.
 *   After the peer timeout window, remaining peers must evict it
 *   and all agree on the new leader.
 *
 * Test 3 — Matching routes through leader:
 *   A non-leader places a resting buy. Another non-leader submits a sell.
 *   The sell must be forwarded to and matched by the leader.
 *   All peers must reflect the correct filled state.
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

function printBooks(peers) {
  for (const [name, peer] of peers) {
    console.log(
      `  ${name} [${peer.shortId}] — bids: ${peer.book.bids.length}  asks: ${peer.book.asks.length}  leader: [${peer.leaderId.slice(0, 6)}]`,
    );
  }
}

async function run() {
  const results = [];

  // ─────────────────────────────────────────────
  // Setup — start 3 peers and wait for discovery
  // ─────────────────────────────────────────────
  console.log("Starting peers...");
  const peerA = new Client();
  const peerB = new Client();
  const peerC = new Client();

  const allPeers = [
    ["PeerA", peerA],
    ["PeerB", peerB],
    ["PeerC", peerC],
  ];

  console.log(`PeerA [${peerA.shortId}] on port ${peerA.port}`);
  console.log(`PeerB [${peerB.shortId}] on port ${peerB.port}`);
  console.log(`PeerC [${peerC.shortId}] on port ${peerC.port}`);

  console.log("\nWaiting for peer discovery via heartbeat...");
  await sleep(8000); // enough for 2+ heartbeat rounds

  // ─────────────────────────────────────────────
  // Test 1 — Leader election
  // ─────────────────────────────────────────────
  console.log("\n=== Test 1: Leader Election ===");

  const expectedLeader = [peerA.peerId, peerB.peerId, peerC.peerId].sort()[0];
  console.log(`  Expected leader: [${expectedLeader.slice(0, 6)}]`);
  printBooks(allPeers);

  results.push(
    assert(
      "PeerA agrees on correct leader",
      peerA.leaderId === expectedLeader,
    ),
    assert(
      "PeerB agrees on correct leader",
      peerB.leaderId === expectedLeader,
    ),
    assert(
      "PeerC agrees on correct leader",
      peerC.leaderId === expectedLeader,
    ),
    assert(
      "Exactly one peer believes it is leader",
      [peerA, peerB, peerC].filter((p) => p.isLeader).length === 1,
    ),
  );

  // ─────────────────────────────────────────────
  // Test 2 — Matching routes through leader
  // ─────────────────────────────────────────────
  console.log("\n=== Test 2: Matching Routes Through Leader ===");

  // Find who is leader and who are followers
  const leader = [peerA, peerB, peerC].find((p) => p.isLeader);
  const [follower1, follower2] = [peerA, peerB, peerC].filter(
    (p) => !p.isLeader,
  );

  console.log(`  Leader:    [${leader.shortId}]`);
  console.log(`  Follower1: [${follower1.shortId}]`);
  console.log(`  Follower2: [${follower2.shortId}]`);

  // Follower1 places a resting buy
  console.log(`\n  Follower1 submitting buy qty:10 @100...`);
  await follower1.submitOrder("buy", 100, 10);
  await sleep(1000); // let it propagate

  // Follower2 submits a matching sell
  console.log(`  Follower2 submitting sell qty:10 @100...`);
  await follower2.submitOrder("sell", 100, 10);
  await sleep(2000); // let fill propagate

  console.log("\n  Book state after match:");
  printBooks(allPeers);

  results.push(
    assert("Leader: buy fully matched — 0 bids", leader.book.bids.length === 0),
    assert("Leader: sell fully matched — 0 asks", leader.book.asks.length === 0),
    assert(
      "Follower1: 0 bids, 0 asks",
      follower1.book.bids.length === 0 && follower1.book.asks.length === 0,
    ),
    assert(
      "Follower2: 0 bids, 0 asks",
      follower2.book.bids.length === 0 && follower2.book.asks.length === 0,
    ),
  );

  // ─────────────────────────────────────────────
  // Test 3 — Leader failover
  // ─────────────────────────────────────────────
  console.log("\n=== Test 3: Leader Failover ===");

  const oldLeaderId = leader.leaderId;
  console.log(`  Stopping current leader [${leader.shortId}]...`);
  leader.stop();

  // Wait for remaining peers to evict the dead leader (PEER_TIMEOUT = 10s + evict check = 5s)
  console.log("  Waiting for eviction window (15s)...");
  await sleep(15000);

  const survivors = allPeers
    .filter(([, p]) => p !== leader)
    .map(([name, p]) => [name, p]);

  const newExpectedLeader = survivors
    .map(([, p]) => p.peerId)
    .sort()[0];

  console.log(`  Expected new leader: [${newExpectedLeader.slice(0, 6)}]`);
  console.log("\n  Book state after failover:");
  printBooks(survivors);

  results.push(
    assert(
      "Old leader evicted from Follower1's peer list",
      !follower1._peers.has(oldLeaderId),
    ),
    assert(
      "Old leader evicted from Follower2's peer list",
      !follower2._peers.has(oldLeaderId),
    ),
    assert(
      "Follower1 agrees on new leader",
      follower1.leaderId === newExpectedLeader,
    ),
    assert(
      "Follower2 agrees on new leader",
      follower2.leaderId === newExpectedLeader,
    ),
    assert(
      "Exactly one survivor believes it is leader",
      survivors.filter(([, p]) => p.isLeader).length === 1,
    ),
  );

  // ─────────────────────────────────────────────
  // Summary
  // ─────────────────────────────────────────────
  console.log(
    `\n${results.every(Boolean) ? "All tests passed" : "Some tests FAILED"} (${results.filter(Boolean).length}/${results.length})`,
  );

  survivors.forEach(([, p]) => p.stop());
  process.exit(results.every(Boolean) ? 0 : 1);
}

run().catch((err) => {
  console.error("Test error:", err.message);
  process.exit(1);
});
