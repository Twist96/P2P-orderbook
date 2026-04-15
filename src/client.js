"use strict";

const { PeerRPCServer, PeerRPCClient } = require("grenache-nodejs-ws");
const Link = require("grenache-nodejs-link");
const Order = require("./Order");
const OrderBook = require("./OrderBook");

const SERVICE_NAME = "orderbook_sync";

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

const book = new OrderBook();

// Announce this peer non DHT every second
setInterval(() => {
  link.announce(SERVICE_NAME, port, {});
}, 1000);

// Receive orders from other peers
service.on("request", (rid, key, payload, handler) => {
  if (payload.type === "fill") {
    book.applyFill(payload.id, payload.quantity);
    handler.reply(null, { status: "ok" });
    return;
  }

  if (!book.hasOrder(payload.id)) {
    const order = Object.assign(
      new Order(payload.side, payload.price, payload.quantity),
      payload,
    );
    console.log("Received order from peer:", order);
    book.addOrder(order);
    console.log(
      "Book state - bids:",
      book.bids.length,
      "asks:",
      book.asks.length,
    );
  }
  handler.reply(null, { status: "ok" });
});

// Submit a new order locally and broadcast to other peers
function submitOrder(side, price, quantity) {
  const order = new Order(side, price, quantity);
  book.addOrder(order);

  client.map(
    SERVICE_NAME,
    { type: "order", ...order },
    { timeout: 10000 },
    (err, result) => {
      if (err) console.log("Broadcast error:", err.message);
    },
  );
  console.log("Submited order:", order);
  console.log("Book state - bids:", book.bids.length, "ask:", book.asks.length);
}

book.on("fill", ({ id, quantity }) => {
  client.map(
    SERVICE_NAME,
    { type: "fill", id, quantity },
    { timeout: 5000 },
    (err, result) => {
      if (err) console.log("Broadcast error:", err.message);
    },
  );
});

//Example: submit a test otder after 2s (so peers have time to announce)
setTimeout(() => {
  submitOrder("sell", 100, 10);
}, 15000);
