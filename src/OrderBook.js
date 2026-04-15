const EventEmitter = require("events");

class OrderBook extends EventEmitter {
  bids = [];
  asks = [];
  _seen = new Set();

  _match(incoming, resting) {
    const filled = Math.min(incoming.quantity, resting.quantity);
    incoming.quantity -= filled;
    resting.quantity -= filled;
    this.emit("fill", { id: resting.id, quantity: resting.quantity });
  }

  addOrder(order) {
    // super()
    if (this._seen.has(order.id)) return;
    this._seen.add(order.id);
    if (order.side === "buy") {
      this.asks.sort((a, b) => a.price - b.price);
      while (
        order.quantity > 0 &&
        this.asks.length > 0 &&
        order.price >= this.asks[0].price
      ) {
        this._match(order, this.asks[0]);
        if (this.asks[0].quantity === 0) this.asks.shift();
      }

      if (order.quantity > 0) {
        this.bids.push(order);
        this.bids.sort((a, b) => b.price - a.price);
      }
    } else {
      this.bids.sort((a, b) => b.price - a.price);
      while (
        order.quantity > 0 &&
        this.bids.length > 0 &&
        order.price <= this.bids[0].price
      ) {
        this._match(order, this.bids[0]);
        if (this.bids[0].quantity === 0) this.bids.shift();
      }

      if (order.quantity > 0) {
        this.asks.push(order);
        this.asks.sort((a, b) => a.price - b.price);
      }
    }
  }

  storeOrder(order) {
    if (this._seen.has(order.id)) return;
    this._seen.add(order.id);
    if (order.quantity <= 0) return;
    if (order.side === "buy") {
      this.bids.push(order);
      this.bids.sort((a, b) => b.price - a.price);
    } else {
      this.asks.push(order);
      this.asks.sort((a, b) => a.price - b.price);
    }
  }

  applyFill(id, quantity) {
    const order = [...this.bids, ...this.asks].find((o) => o.id === id);
    if (!order) return;
    order.quantity = quantity;
    if (order.quantity === 0) {
      this.bids = this.bids.filter((o) => o.id !== id);
      this.asks = this.asks.filter((o) => o.id !== id);
    }
  }

  hasOrder(id) {
    return this._seen.has(id);
  }
}

module.exports = OrderBook;
