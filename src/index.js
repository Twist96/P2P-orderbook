"use strict";

const Client = require("./OrderBookClient");

process.on("uncaughtException", (err) =>
  console.error("Uncaught exception:", err.message),
);

const peer = new Client();
console.log(`Peer [${peer.shortId}] started on port ${peer.port}`);

setTimeout(() => {
  peer.submitOrder("sell", 100, 10);
}, 15000);
