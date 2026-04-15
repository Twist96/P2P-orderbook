class OrderBook {
  bids = [];
  asks = [];

  _match(incoming, resting) {
    const filled = Math.min(incoming.quantity, resting.quantity);
    incoming.quantity -= filled;
    resting.quantity -= filled;
  }

  addOrder(order) {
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
}

module.exports = OrderBook;
