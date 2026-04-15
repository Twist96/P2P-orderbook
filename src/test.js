const Order = require("./Order");
const OrderBook = require("./OrderBook");

const book = new OrderBook();

//Test 1: No match - order goes to book
const sell1 = new Order("sell", 100, 10);
book.addOrder(sell1);
console.log("Test 1 - ask added:", book.asks.length === 1); // true

//Test 2: Full match - both orders full filled, book is empty
const buy1 = new Order("buy", 100, 10);
book.addOrder(buy1);
console.log(
  "Test 2 - full match, book empty:",
  book.asks.length === 0 && book.bids.length === 0,
); //true

//Test 3: Partial match - sell 10, buy 6 -> 4 remains on ask side
const sell2 = new Order("sell", 100, 10);
const buy2 = new Order("buy", 100, 6);
book.addOrder(sell2);
book.addOrder(buy2);
console.log(
  "Test 3 - partial match, 4 remains on ask side:",
  book.asks.length === 1 && book.asks[0].quantity === 4,
); //true

// Test 4: storeOrder adds at given quantity without matching
const sell3 = new Order("sell", 100, 3); // simulates a post-match quantity from a peer
book.storeOrder(sell3);
console.log(
  "Test 4 - storeOrder adds at given quantity without matching:",
  book.asks.length === 2 && book.asks.some((o) => o.id === sell3.id && o.quantity === 3),
); // true

// Test 5: storeOrder ignores fully matched orders (quantity = 0)
const sell4 = new Order("sell", 100, 0);
book.storeOrder(sell4);
console.log(
  "Test 5 - storeOrder skips zero-quantity order:",
  book.asks.length === 2 && !book.asks.some((o) => o.id === sell4.id),
); // true
