"use strict";

const { PeerRPCServer, PeerRPCClient } = require("grenache-nodejs-ws");
const Link = require("grenache-nodejs-link");
const { randomUUID } = require("crypto");
const Order = require("./Order");
const OrderBook = require("./OrderBook");

const SERVICE_NAME = "orderbook_sync";

let nextPort = 1025;

class Client {
  constructor({ grape = "http://127.0.0.1:30001" } = {}) {
    this.peerId = randomUUID();
    this.book = new OrderBook();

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
    this._announceInterval = setInterval(() => {
      this.link.announce(SERVICE_NAME, this.port, {});
    }, 1000);
  }

  get shortId() {
    return this.peerId.slice(0, 6);
  }

  _setupHandlers() {
    this.service.on("request", (_rid, _key, payload, handler) => {
      if (payload.type === "fill") {
        this.book.applyFill(payload.id, payload.quantity);
        handler.reply(null, { status: "ok" });
        return;
      }

      if (payload.type === "order") {
        if (!this.book.hasOrder(payload.id)) {
          const order = Object.assign(
            new Order(payload.side, payload.price, payload.quantity),
            payload,
          );
          this.book.addOrder(order);
          console.log(
            `[${this.shortId}] Received order — ${order.side} qty:${order.quantity} @${order.price}`,
          );
        }
        handler.reply(null, { status: "ok" });
        return;
      }

      handler.reply(null, { status: "unknown" });
    });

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

  async submitOrder(side, price, quantity) {
    const order = new Order(side, price, quantity);
    console.log(
      `[${this.shortId}] Submitting ${side} qty:${quantity} @${price}`,
    );

    this.book.addOrder(order);

    await new Promise((resolve) => {
      this.rpcClient.map(
        SERVICE_NAME,
        { type: "order", peerId: this.peerId, ...order },
        { timeout: 10000 },
        (err) => {
          if (err)
            console.log(`[${this.shortId}] Broadcast error:`, err.message);
          resolve();
        },
      );
    });

    console.log(
      `[${this.shortId}] Book — bids: ${this.book.bids.length} asks: ${this.book.asks.length}`,
    );

    return order;
  }

  stop() {
    clearInterval(this._announceInterval);
    this.server.stop();
    this.link.stop();
  }
}

module.exports = Client;
