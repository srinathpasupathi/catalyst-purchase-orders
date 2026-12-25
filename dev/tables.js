'use strict';
exports.TABLES = {
  PurchaseOrders: {
    order_id: { max: 36, unique: true }, order_no: { int: true, unique: true },
    person_id: { max: 30 }, person_name: { max: 100 }, at_ms: { int: true }, details: { max: 10000 },
  },
  PurchaseEvents: {
    event_key: { max: 45, unique: true }, order_id: { max: 36 }, event_no: { int: true }, action_id: { max: 36 }, asked_hash: { max: 32 },
    event_type: { max: 20 }, person_id: { max: 30 }, person_name: { max: 100 }, at_ms: { int: true }, details: { max: 10000 },
  },
};
