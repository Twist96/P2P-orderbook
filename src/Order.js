const { randomUUID } = require("crypto");

class Order {
  constructor(side, price, quantity) {
    this.id = randomUUID();
    this.side = side;
    this.price = price;
    this.quantity = quantity;
    this.timestamp = Date.now();
  }
}

module.exports = Order;
