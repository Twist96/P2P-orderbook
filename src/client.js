"use strict";

const { PeerRPCServer, PeerRPCClient } = require("grenache-nodejs-ws");
const Link = require("grenache-nodejs-link");
const { randomUUID } = require("crypto");
const Order = require("./Order");
const OrderBook = require("./OrderBook");

const SERVICE_NAME = "orderbook_sync";
const LOCK_TIMEOUT = 5000;
const LOCK_RETRY_MS = () => 100 + Math.random() * 200;

const link = new Link({ grape: "http://127.0.0.1:30001" });
link.start();

const server = new PeerRPCServer(link, { timeout: 1000 });
server.init();

const client = new PeerRPCClient(link, {});
client.init();

const port = 1024 + Math.floor(Math.random() * 1000);
const service = server.transport("server");
service.listen(port);

service.on("error", (err) => console.error("Service error:", err.message));
client.on("error", (err) => console.error("Client error:", err.message));
process.on("uncaughtException", (err) =>
  console.error("Uncaught exception:", err.message),
);

const peerId = randomUUID();
let lockHolder = null;
const book = new OrderBook();

setInterval(() => {
  link.announce(SERVICE_NAME, port, {});
}, 1000);

service.on("request", (rid, key, payload, handler) => {
  if (payload.type === "lock_acquire") {
    if (lockHolder !== null && lockHolder !== payload.peerId) {
      handler.reply(null, { granted: false });
    } else {
      lockHolder = payload.peerId;
      handler.reply(null, { granted: true });
    }
    return;
  }

  if (payload.type === "lock_release") {
    if (lockHolder === payload.peerId) lockHolder = null;
    handler.reply(null, { status: "ok" });
    return;
  }

  if (payload.type === "fill") {
    book.applyFill(payload.id, payload.quantity);
    handler.reply(null, { status: "ok" });
    return;
  }

  if (payload.type === "order") {
    if (!book.hasOrder(payload.id)) {
      const order = Object.assign(
        new Order(payload.side, payload.price, payload.quantity),
        payload,
      );
      console.log("Received order from peer:", order);
      book.storeOrder(order); // store only — submitter already matched
      console.log(
        "Book state - bids:",
        book.bids.length,
        "asks:",
        book.asks.length,
      );
    }
    handler.reply(null, { status: "ok" });
    return;
  }

  handler.reply(null, { status: "unknown" });
});

function acquireLock() {
  return new Promise((resolve, reject) => {
    if (lockHolder !== null && lockHolder !== peerId) {
      return setTimeout(
        () => acquireLock().then(resolve, reject),
        LOCK_RETRY_MS(),
      );
    }
    lockHolder = peerId; // optimistically claim locally
    client.map(
      SERVICE_NAME,
      { type: "lock_acquire", peerId },
      { timeout: LOCK_TIMEOUT },
      (err, results) => {
        const denied =
          !err && results && results.some((r) => r && !r.granted);
        if (denied) {
          lockHolder = null; // revert — a peer denied us
          return setTimeout(
            () => acquireLock().then(resolve, reject),
            LOCK_RETRY_MS(),
          );
        }
        resolve();
      },
    );
  });
}

function releaseLock() {
  lockHolder = null;
  return new Promise((resolve) => {
    client.map(
      SERVICE_NAME,
      { type: "lock_release", peerId },
      { timeout: LOCK_TIMEOUT },
      () => resolve(),
    );
  });
}

book.on("fill", ({ id, quantity }) => {
  client.map(
    SERVICE_NAME,
    { type: "fill", id, quantity },
    { timeout: 5000 },
    (err) => {
      if (err) console.log("Fill broadcast error:", err.message);
    },
  );
});

async function submitOrder(side, price, quantity) {
  const order = new Order(side, price, quantity);

  await acquireLock();
  try {
    book.addOrder(order); // match locally → fills emitted → broadcast via book.on('fill')

    await new Promise((resolve) => {
      client.map(
        SERVICE_NAME,
        { type: "order", peerId, ...order }, // post-match quantity
        { timeout: 10000 },
        (err) => {
          if (err) console.log("Broadcast error:", err.message);
          resolve();
        },
      );
    });
  } finally {
    await releaseLock();
  }

  console.log("Submitted order:", order);
  console.log("Book state - bids:", book.bids.length, "asks:", book.asks.length);
}

setTimeout(() => {
  submitOrder("sell", 100, 10);
}, 15000);
