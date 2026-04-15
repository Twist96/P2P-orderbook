"use strict";

const { PeerRPCServer, PeerRPCClient } = require("grenache-nodejs-ws");
const Link = require("grenache-nodejs-link");
const { randomUUID } = require("crypto");
const Order = require("./Order");
const OrderBook = require("./OrderBook");

const SERVICE_NAME = "orderbook_sync";
const HEARTBEAT_INTERVAL = 3000;
const PEER_TIMEOUT = 10000;
const EVICT_INTERVAL = 5000;

let nextPort = 1025;

class Client {
  constructor({ grape = "http://127.0.0.1:30001" } = {}) {
    this.peerId = randomUUID();
    this.book = new OrderBook();

    // peerId → last seen timestamp
    this._peers = new Map();

    this.link = new Link({ grape });
    this.link.start();

    this.server = new PeerRPCServer(this.link, { timeout: 1000 });
    this.server.init();

    this.rpcClient = new PeerRPCClient(this.link, {});
    this.rpcClient.init();

    this.port = nextPort++;
    this.service = this.server.transport("server");
    this.service.listen(this.port);

    this.service.on("error", (err) =>
      console.error(`[${this.shortId}] Service error:`, err.message),
    );
    this.rpcClient.on("error", (err) =>
      console.error(`[${this.shortId}] Client error:`, err.message),
    );

    this._setupHandlers();

    // Announce to Grape DHT every second
    this._announceInterval = setInterval(() => {
      this.link.announce(SERVICE_NAME, this.port, {});
    }, 1000);

    // Broadcast heartbeat to all peers every 3s
    this._heartbeatInterval = setInterval(() => {
      this.rpcClient.map(
        SERVICE_NAME,
        { type: "hello", peerId: this.peerId },
        { timeout: 5000 },
        () => {},
      );
    }, HEARTBEAT_INTERVAL);

    // Evict silent peers every 5s
    this._evictInterval = setInterval(() => {
      const now = Date.now();
      for (const [id, lastSeen] of this._peers) {
        if (now - lastSeen > PEER_TIMEOUT) {
          this._peers.delete(id);
          console.log(
            `[${this.shortId}] Peer ${id.slice(0, 6)} evicted (timed out). Leader: [${this.leaderId.slice(0, 6)}]`,
          );
        }
      }
    }, EVICT_INTERVAL);
  }

  get shortId() {
    return this.peerId.slice(0, 6);
  }

  // Leader is the lexicographically lowest peerId among all known peers + self
  get leaderId() {
    const allIds = [...this._peers.keys(), this.peerId];
    return allIds.sort()[0];
  }

  get isLeader() {
    return this.leaderId === this.peerId;
  }

  _setupHandlers() {
    this.service.on("request", (_rid, _key, payload, handler) => {
      if (payload.type === "hello") {
        if (payload.peerId !== this.peerId && !this._peers.has(payload.peerId)) {
          console.log(
            `[${this.shortId}] Peer ${payload.peerId.slice(0, 6)} joined. Leader: [${this.leaderId.slice(0, 6)}]`,
          );
        }
        this._peers.set(payload.peerId, Date.now());
        handler.reply(null, { status: "ok" });
        return;
      }

      if (payload.type === "fill") {
        this.book.applyFill(payload.id, payload.quantity);
        handler.reply(null, { status: "ok" });
        return;
      }

      // Non-leader peers forward orders here to be matched by the leader
      if (payload.type === "submit") {
        if (!this.isLeader) {
          handler.reply(new Error("not the leader"), null);
          return;
        }
        const order = Object.assign(
          new Order(payload.side, payload.price, payload.quantity),
          payload,
        );
        this.book.addOrder(order);
        this._broadcastOrder(order);
        console.log(
          `[${this.shortId}] (leader) Matched order — ${order.side} qty:${order.quantity} @${order.price}`,
        );
        handler.reply(null, { status: "ok", order });
        return;
      }

      // Broadcast from leader: store without matching
      if (payload.type === "order") {
        if (!this.book.hasOrder(payload.id)) {
          const order = Object.assign(
            new Order(payload.side, payload.price, payload.quantity),
            payload,
          );
          this.book.storeOrder(order);
          console.log(
            `[${this.shortId}] Received order — ${order.side} qty:${order.quantity} @${order.price}`,
          );
        }
        handler.reply(null, { status: "ok" });
        return;
      }

      handler.reply(null, { status: "unknown" });
    });

    // Leader emits fills — broadcast to all peers
    this.book.on("fill", ({ id, quantity }) => {
      this.rpcClient.map(
        SERVICE_NAME,
        { type: "fill", id, quantity },
        { timeout: 5000 },
        (err) => {
          if (err)
            console.log(`[${this.shortId}] Fill broadcast error:`, err.message);
        },
      );
    });
  }

  _broadcastOrder(order) {
    this.rpcClient.map(
      SERVICE_NAME,
      { type: "order", peerId: this.peerId, ...order },
      { timeout: 10000 },
      (err) => {
        if (err)
          console.log(`[${this.shortId}] Order broadcast error:`, err.message);
      },
    );
  }

  async submitOrder(side, price, quantity) {
    const order = new Order(side, price, quantity);
    console.log(
      `[${this.shortId}] Submitting ${side} qty:${quantity} @${price} | Leader: [${this.leaderId.slice(0, 6)}]`,
    );

    if (this.isLeader) {
      // Match locally — no network round trip needed
      this.book.addOrder(order);
      this._broadcastOrder(order);
    } else {
      // Forward to leader to match
      await new Promise((resolve) => {
        this.rpcClient.request(
          SERVICE_NAME,
          { type: "submit", peerId: this.peerId, ...order },
          { timeout: 10000 },
          (err) => {
            if (err)
              console.log(`[${this.shortId}] Forward to leader error:`, err.message);
            resolve();
          },
        );
      });
    }

    console.log(
      `[${this.shortId}] Book — bids: ${this.book.bids.length} asks: ${this.book.asks.length}`,
    );

    return order;
  }

  stop() {
    clearInterval(this._announceInterval);
    clearInterval(this._heartbeatInterval);
    clearInterval(this._evictInterval);
    this.server.stop();
    this.link.stop();
  }
}

module.exports = Client;
