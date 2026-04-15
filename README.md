# BFX Challenge — Simplified P2P Distributed Exchange

A peer-to-peer distributed order book built with Node.js and Grenache (WebSocket transport).

---

## Setup

### 1. Start the Grape DHT

```bash
grape --dp 20001 --aph 30001 --bn '127.0.0.1:20002'
grape --dp 20002 --aph 40001 --bn '127.0.0.1:20001'
```

### 2. Run peers (each in its own terminal)

```bash
node index.js
node index.js
node index.js
```

### 3. Run unit tests (no Grape required)

```bash
node src/test.js
```

### 4. Run the race condition test (requires Grape)

```bash
node src/client-test.js
```

---

## What Was Implemented

### Order (`src/Order.js`)

Each order has a UUID, side (`buy`/`sell`), price, quantity, and timestamp.

### OrderBook (`src/OrderBook.js`)

- Price-time priority matching engine for both buy and sell sides
- Deduplication via a `_seen` Set to prevent processing the same order twice
- `addOrder(order)` — adds and matches an incoming order
- `storeOrder(order)` — stores an order at its given quantity without matching (used for peer-received orders)
- `applyFill(id, quantity)` — updates a resting order's quantity after a remote fill
- Emits `fill` events via `EventEmitter` when a match occurs

### OrderBookClient (`src/OrderBookClient.js`)

- Each peer runs its own RPC server and client over Grenache WebSocket
- Announces itself to the DHT every second
- `submitOrder(side, price, quantity)` — adds order locally then broadcasts it to all peers
- On receiving an order from a peer: adds it to the local book with `addOrder`
- On receiving a fill from a peer: applies it via `applyFill`
- Fill events from local matching are broadcast to all peers automatically

### Message Protocol

All messages are typed via a `type` field:

| type    | direction        | purpose                      |
| ------- | ---------------- | ---------------------------- |
| `order` | peer → all peers | broadcast a new order        |
| `fill`  | peer → all peers | notify peers of a match/fill |

---

## What Is Missing for a Complete Implementation

### 1. Distributed Concurrency Control (Race Condition)

The most critical missing piece. When two peers simultaneously submit orders that both match against the same resting order, they each match independently, causing a double-fill. The books diverge.

A proper solution would require one of:

- **A designated leader peer** that is the sole matching authority; others submit to it
- **A distributed lock** (two-phase commit over Grape) so only one peer matches at a time
- **Optimistic concurrency with sequence numbers** — each fill includes a version; peers reject stale fills and re-sync

We attempted a distributed lock implementation in this repo (see git history). The approach was sound but the interaction between Grenache's self-routing (a peer can receive its own broadcast) and the local lock state caused a deadlock under concurrent load.

### 2. Book Synchronisation on Peer Join

When a new peer connects, its order book is empty. It will not receive any orders that were submitted before it joined. A complete implementation needs a **state sync handshake**: on join, the new peer requests a full snapshot of the current book from an existing peer.

---

## Known Limitations and Issues

### 1. Race Condition (Double-Fill)

As described above, two peers simultaneously matching against the same resting order will both fill it. This is the most significant correctness issue. Without a coordination mechanism the exchange cannot guarantee that a resting order is only filled once. I'm actively working on that and will provide a PR to fix it.

### 2. Self-Routing in Grenache

`client.map` discovers and sends to all peers registered under the service name, including the peer itself (since each peer announces its own port to Grape). This means a peer's own service handler can receive its own broadcast. In the distributed lock implementation, this caused the peer to veto its own lock request. Code that relies on `client.map` must account for this.

### 3. No Book Reconciliation

When books diverge (race condition, missed messages, or a peer restart), there is no mechanism to detect or repair the divergence. In a production system, periodic book hash comparisons between peers could detect drift, triggering a re-sync.
