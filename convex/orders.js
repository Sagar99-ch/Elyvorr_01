import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { priceCoupon } from "./lib/couponPricing";
import { requireAdmin } from "./lib/requireAdmin";

// ==================================================
// CONSTANTS
// ==================================================

const STOCK_RESERVATION_MINUTES = 30;

const STOCK_RESERVATION_MS = STOCK_RESERVATION_MINUTES * 60 * 1000;

// ==================================================
// GENERATE ORDER NUMBER
// ==================================================

function generateOrderNumber() {
  const timestamp = Date.now().toString().slice(-8);

  const random = Math.floor(1000 + Math.random() * 9000);

  return `ELY-${timestamp}-${random}`;
}

// ==================================================
// VALIDATE EXPECTED PAYMENT AMOUNT
// ==================================================

function validateExpectedTotal(expectedTotal, actualTotal) {
  if (expectedTotal === undefined) {
    return;
  }

  if (
    !Number.isFinite(expectedTotal) ||
    Math.round(expectedTotal * 100) !== Math.round(actualTotal * 100)
  ) {
    throw new Error(
      "Order amount has changed. Please review your bag and try again."
    );
  }
}

// ==================================================
// CUSTOMER SAFE ORDER RESPONSE
// ==================================================

function customerSafeOrder(order) {
  return {
    _id: order._id,

    orderNumber: order.orderNumber,

    paymentStatus: order.paymentStatus,
    paymentId: order.paymentId,

    orderStatus: order.orderStatus,

    couponCode: order.couponCode,
    couponDiscount: order.couponDiscount,

    subtotal: order.subtotal,
    discount: order.discount,
    shipping: order.shipping,
    gst: order.gst,
    total: order.total,

    items: order.items,

    awbCode: order.awbCode,
    courierName: order.courierName,
    shippingStatus: order.shippingStatus,
    trackingUrl: order.trackingUrl,

    delhiveryWaybill: order.delhiveryWaybill,
    delhiveryPickupId: order.delhiveryPickupId,
    delhiveryStatus: order.delhiveryStatus,
    delhiveryStatusCode: order.delhiveryStatusCode,
    delhiveryManifestedAt: order.delhiveryManifestedAt,

    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    shippedAt: order.shippedAt,
    deliveredAt: order.deliveredAt,
  };
}

// ==================================================
// STOCK RESERVATION HELPERS
// ==================================================

function toQuantityMap(items) {
  const map = new Map();

  for (const item of items) {
    const key = String(item.productId);

    map.set(key, (map.get(key) || 0) + Number(item.quantity || 0));
  }

  return map;
}

function isSameCart(orderItems, cartQuantities) {
  const orderQuantities = toQuantityMap(orderItems);

  if (orderQuantities.size !== cartQuantities.size) {
    return false;
  }

  for (const [productId, quantity] of orderQuantities) {
    if (cartQuantities.get(productId) !== quantity) {
      return false;
    }
  }

  return true;
}

// ==================================================
// CREATE PENDING ORDER
// ==================================================

export const createPendingOrder = mutation({
  args: {
    sessionId: v.string(),

    couponCode: v.optional(v.string()),

    // FIX: Accept expectedTotal from PaymentPage.jsx
    expectedTotal: v.optional(v.number()),
  },

  handler: async (ctx, args) => {
    if (!args.sessionId.trim()) {
      throw new Error("Invalid checkout session.");
    }

    const now = Date.now();

    // ==============================================
    // GET DELIVERY ADDRESS
    // ==============================================

    const address = await ctx.db
      .query("addresses")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .first();

    if (!address) {
      throw new Error("Delivery address is required before placing the order.");
    }

    // ==============================================
    // GET CART ITEMS
    // ==============================================

    const cartItems = await ctx.db
      .query("cart")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .collect();

    if (cartItems.length === 0) {
      throw new Error("Your shopping bag is empty.");
    }

    // ==============================================
    // GET EXISTING ORDERS
    // ==============================================

    const existingOrders = await ctx.db
      .query("orders")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .collect();

    const pendingReservedOrders = existingOrders.filter(
      (order) =>
        order.paymentStatus === "pending" && order.stockReserved === true
    );

    const cartQuantities = toQuantityMap(cartItems);

    // ==============================================
    // REUSE ACTIVE STOCK RESERVATION
    // ==============================================

    for (const order of pendingReservedOrders) {
      const expiry = Number(order.stockReservationExpiresAt || 0);

      if (expiry > now && isSameCart(order.items || [], cartQuantities)) {
        const existingCoupon = order.couponCode || "";

        const requestedCoupon = (args.couponCode || "").trim().toUpperCase();

        if (existingCoupon !== requestedCoupon) {
          throw new Error(
            "An existing payment reservation is active. Please wait for it to expire before changing coupons."
          );
        }

        // FIX: Validate existing reserved order amount

        validateExpectedTotal(args.expectedTotal, order.total);

        return {
          success: true,
          reused: true,

          orderId: order._id,
          orderNumber: order.orderNumber,

          subtotal: order.subtotal,
          discount: order.discount,
          shipping: order.shipping,
          gst: order.gst,
          total: order.total,

          stockReservationExpiresAt: order.stockReservationExpiresAt,

          itemCount: (order.items || []).reduce(
            (count, item) => count + Number(item.quantity || 0),
            0
          ),
        };
      }
    }

    // ==============================================
    // RELEASE OLD STOCK RESERVATIONS
    // ==============================================

    for (const order of pendingReservedOrders) {
      for (const item of order.items || []) {
        const product = await ctx.db.get(item.productId);

        if (product) {
          await ctx.db.patch(product._id, {
            stock: Number(product.stock || 0) + Number(item.quantity || 0),
          });
        }
      }

      await ctx.db.patch(order._id, {
        stockReserved: false,

        stockReleasedAt: now,

        paymentStatus: "cancelled",

        orderStatus: "cancelled",

        updatedAt: now,
      });
    }

    // ==============================================
    // BUILD ORDER ITEMS
    // ==============================================

    const orderItems = [];

    let subtotal = 0;

    let discount = 0;

    let removedInvalidItem = false;

    // ==============================================
    // VALIDATE PRODUCTS
    // ==============================================

    for (const cartItem of cartItems) {
      const product = await ctx.db.get(cartItem.productId);

      // Product not found

      if (!product) {
        await ctx.db.delete(cartItem._id);

        removedInvalidItem = true;

        continue;
      }

      // Product inactive

      if (!product.isActive) {
        await ctx.db.delete(cartItem._id);

        removedInvalidItem = true;

        continue;
      }

      // Validate quantity

      const quantity = Number(cartItem.quantity || 0);

      if (!Number.isFinite(quantity) || quantity <= 0) {
        throw new Error(`${product.name} has an invalid quantity.`);
      }

      if (!Number.isInteger(quantity)) {
        throw new Error(`${product.name} quantity must be a whole number.`);
      }

      // Validate selling price

      const sellingPrice = Number(product.price || 0);

      if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
        throw new Error(`${product.name} has an invalid selling price.`);
      }

      // Validate available stock

      const availableStock = Number(product.stock || 0);

      if (!Number.isFinite(availableStock) || availableStock < quantity) {
        throw new Error(
          `${product.name} does not have enough stock. Available stock: ${Math.max(
            0,
            availableStock
          )}.`
        );
      }

      // Calculate selling price subtotal

      const itemSubtotal = sellingPrice * quantity;

      subtotal += itemSubtotal;

      // Existing product discount
      // Already included in the selling price

      const oldPrice = Number(product.oldPrice || 0);

      if (Number.isFinite(oldPrice) && oldPrice > sellingPrice) {
        discount += (oldPrice - sellingPrice) * quantity;
      }

      // ============================================
      // ORDER ITEM SNAPSHOT
      // ============================================

      orderItems.push({
        productId: product._id,

        name: product.name,

        volume: product.volume,

        price: sellingPrice,

        quantity,

        image: product.image,

        // Delhivery shipping details

        sku: product.sku,

        weight: product.weight,

        length: product.length,

        breadth: product.breadth,

        height: product.height,
      });
    }

    // ==============================================
    // HANDLE INVALID CART PRODUCTS
    // ==============================================

    if (removedInvalidItem) {
      return {
        success: false,

        removedInvalidItems: true,

        message:
          orderItems.length === 0
            ? "All products in your bag are no longer available. They have been removed from your bag. Please add available products and try again."
            : "One or more products in your bag are no longer available. They were removed from your bag. Please review your bag and try again.",
      };
    }

    // ==============================================
    // ROUND AMOUNTS
    // ==============================================

    subtotal = Number(subtotal.toFixed(2));

    discount = Number(discount.toFixed(2));

    // ==============================================
    // SHIPPING AND GST
    // ==============================================

    const shipping = 1;

    const gst = 0;

    // ==============================================
    // ADVANCED COUPON VALIDATION
    // ==============================================

    const coupon = args.couponCode
      ? await priceCoupon(
          ctx,
          args.couponCode,
          orderItems,
          address.mobile,
          args.sessionId
        )
      : null;

    if (coupon && !coupon.valid) {
      throw new Error(coupon.message);
    }

    const couponDiscount = coupon?.discount || 0;

    // ==============================================
    // FINAL PAYABLE AMOUNT
    // ==============================================
    //
    // Product discount is already included in price.
    // Only coupon discount is deducted here.
    //
    // Total = Subtotal + Shipping + GST - Coupon
    //
    // ==============================================

    const total = Number(
      (subtotal + shipping + gst - couponDiscount).toFixed(2)
    );

    // ==============================================
    // FIX: VALIDATE EXPECTED TOTAL
    // ==============================================
    //
    // Frontend amount must match backend amount.
    // Backend remains the source of truth.
    //
    // ==============================================

    validateExpectedTotal(args.expectedTotal, total);

    // ==============================================
    // RESERVE STOCK
    // ==============================================

    for (const item of orderItems) {
      const product = await ctx.db.get(item.productId);

      if (!product) {
        throw new Error(`${item.name} is no longer available.`);
      }

      const currentStock = Number(product.stock || 0);

      if (currentStock < item.quantity) {
        throw new Error(
          `${item.name} is no longer available in the requested quantity.`
        );
      }

      await ctx.db.patch(product._id, {
        stock: currentStock - item.quantity,
      });
    }

    // ==============================================
    // GENERATE ORDER NUMBER
    // ==============================================

    const orderNumber = generateOrderNumber();

    const stockReservationExpiresAt = now + STOCK_RESERVATION_MS;

    // ==============================================
    // CREATE ORDER
    // ==============================================

    const orderId = await ctx.db.insert("orders", {
      sessionId: args.sessionId,

      orderNumber,

      // Customer details

      customerName: address.fullName,

      mobile: address.mobile,

      address: address.address,

      city: address.city,

      state: address.state,

      pincode: address.pincode,

      // Order items

      items: orderItems,

      // Payment summary

      subtotal,

      discount,

      shipping,

      gst,

      // Coupon details

      ...(coupon
        ? {
            couponCode: coupon.code,

            couponDiscount,
          }
        : {}),

      // Actual payable amount

      total,

      // Payment status

      paymentStatus: "pending",

      // Order status

      orderStatus: "pending",

      // Stock reservation

      stockReserved: true,

      stockReservedAt: now,

      stockReservationExpiresAt,

      // Timestamps

      createdAt: now,

      updatedAt: now,
    });

    // ==============================================
    // RETURN ORDER DETAILS
    // ==============================================

    return {
      success: true,

      orderId,

      orderNumber,

      subtotal,

      discount,

      shipping,

      gst,

      total,

      stockReservationExpiresAt,

      itemCount: orderItems.reduce((count, item) => count + item.quantity, 0),
    };
  },
});

// ==================================================
// GET ORDER BY ORDER NUMBER
// ==================================================

export const getOrderByNumber = query({
  args: {
    orderNumber: v.string(),
  },

  handler: async (ctx, args) => {
    const orderNumber = args.orderNumber.trim();

    if (!orderNumber) {
      return null;
    }

    const order = await ctx.db
      .query("orders")
      .withIndex("by_order_number", (q) => q.eq("orderNumber", orderNumber))
      .unique();

    if (!order) {
      return null;
    }

    return customerSafeOrder(order);
  },
});

// ==================================================
// GET ORDER BY ID
// ==================================================

export const getOrderById = query({
  args: {
    orderId: v.id("orders"),

    sessionId: v.string(),
  },

  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.orderId);

    if (!order) {
      return null;
    }

    // Check session ownership

    if (order.sessionId !== args.sessionId) {
      return null;
    }

    return customerSafeOrder(order);
  },
});

// ==================================================
// GET CUSTOMER ORDERS BY SESSION
// ==================================================

export const getOrdersBySession = query({
  args: {
    sessionId: v.string(),
  },

  handler: async (ctx, args) => {
    const orders = await ctx.db
      .query("orders")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .collect();

    return orders.map(customerSafeOrder);
  },
});

// ==================================================
// CANCEL CUSTOMER ORDER
// ==================================================

export const cancelOrder = mutation({
  args: {
    orderId: v.id("orders"),

    sessionId: v.string(),
  },

  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.orderId);

    if (!order) {
      throw new Error("Order not found.");
    }

    // Check session ownership

    if (order.sessionId !== args.sessionId) {
      throw new Error("You are not authorized to cancel this order.");
    }

    // Paid order cannot be cancelled directly

    if (order.paymentStatus === "paid") {
      throw new Error("A paid order cannot be cancelled this way.");
    }

    // Already cancelled

    if (
      order.paymentStatus === "cancelled" ||
      order.orderStatus === "cancelled"
    ) {
      return {
        success: true,

        alreadyCancelled: true,
      };
    }

    // ==============================================
    // RELEASE RESERVED STOCK
    // ==============================================

    if (order.stockReserved === true) {
      for (const item of order.items || []) {
        const product = await ctx.db.get(item.productId);

        if (!product) {
          continue;
        }

        const currentStock = Number(product.stock || 0);

        const quantity = Number(item.quantity || 0);

        await ctx.db.patch(product._id, {
          stock: currentStock + quantity,
        });
      }
    }

    const now = Date.now();

    // ==============================================
    // UPDATE CANCELLED ORDER
    // ==============================================

    await ctx.db.patch(args.orderId, {
      paymentStatus: "cancelled",

      orderStatus: "cancelled",

      stockReserved: false,

      stockReleasedAt: now,

      updatedAt: now,
    });

    return {
      success: true,

      alreadyCancelled: false,
    };
  },
});

// ==================================================
// ADMIN - GET ALL ORDERS
// ==================================================

export const getAllOrders = query({
  args: {
    sessionToken: v.string(),
  },

  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.sessionToken);

    return await ctx.db.query("orders").order("desc").collect();
  },
});

// ==================================================
// ADMIN - UPDATE ORDER STATUS
// ==================================================

export const updateOrderStatus = mutation({
  args: {
    sessionToken: v.string(),

    orderId: v.id("orders"),

    orderStatus: v.string(),
  },

  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.sessionToken);

    const order = await ctx.db.get(args.orderId);

    if (!order) {
      throw new Error("Order not found.");
    }

    const normalizedStatus = String(args.orderStatus || "")
      .trim()
      .toLowerCase();

    const allowedStatuses = [
      "pending",

      "confirmed",

      "processing",

      "packed",

      "shipped",

      "delivered",

      "cancelled",
    ];

    if (!allowedStatuses.includes(normalizedStatus)) {
      throw new Error("Invalid order status.");
    }

    await ctx.db.patch(args.orderId, {
      orderStatus: normalizedStatus,

      updatedAt: Date.now(),
    });

    return {
      success: true,

      orderId: args.orderId,

      orderStatus: normalizedStatus,
    };
  },
});

// ==================================================
// CUSTOMER - TRACK ORDER
// ==================================================

export const getOrderTrackingByNumber = query({
  args: {
    orderNumber: v.string(),
  },

  handler: async (ctx, args) => {
    const orderNumber = args.orderNumber.trim();

    if (!orderNumber) {
      return null;
    }

    const order = await ctx.db
      .query("orders")
      .withIndex("by_order_number", (q) => q.eq("orderNumber", orderNumber))
      .unique();

    if (!order) {
      return null;
    }

    return customerSafeOrder(order);
  },
});

// ==================================================
// ADMIN - DELETE ORDER
// ==================================================

export const deleteOrder = mutation({
  args: {
    sessionToken: v.string(),

    orderId: v.id("orders"),
  },

  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.sessionToken);

    const order = await ctx.db.get(args.orderId);

    if (!order) {
      throw new Error("Order not found.");
    }

    // ==============================================
    // RELEASE STOCK FOR UNPAID ORDER
    // ==============================================

    if (order.stockReserved === true && order.paymentStatus !== "paid") {
      for (const item of order.items || []) {
        const product = await ctx.db.get(item.productId);

        if (product) {
          const currentStock = Number(product.stock || 0);

          const quantity = Number(item.quantity || 0);

          await ctx.db.patch(product._id, {
            stock: currentStock + quantity,
          });
        }
      }
    }

    // Delete order

    await ctx.db.delete(args.orderId);

    return {
      success: true,

      message: "Order deleted successfully.",
    };
  },
});
