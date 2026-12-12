import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireAdmin } from "./lib/requireAdmin";
import { priceCoupon } from "./lib/couponPricing";

// =====================================================
// COUPON FIELDS
// =====================================================

const fields = {
  code: v.string(),

  title: v.string(),

  description: v.string(),

  type: v.union(v.literal("percentage"), v.literal("fixed")),

  value: v.number(),

  minimum: v.number(),

  startsAt: v.number(),

  endsAt: v.number(),

  active: v.boolean(),

  showOnHome: v.boolean(),

  // Advanced coupon settings

  maxUses: v.optional(v.number()),

  maxDiscount: v.optional(v.number()),

  productIds: v.optional(v.array(v.id("products"))),

  firstOrderOnly: v.optional(v.boolean()),

  oncePerCustomer: v.optional(v.boolean()),
};

// =====================================================
// GET ALL COUPONS - ADMIN
// =====================================================

export const list = mutation({
  args: {
    sessionToken: v.string(),
  },

  handler: async (ctx, { sessionToken }) => {
    await requireAdmin(ctx, sessionToken);

    return await ctx.db.query("coupons").collect();
  },
});

// =====================================================
// CREATE OR UPDATE COUPON
// =====================================================

export const save = mutation({
  args: {
    sessionToken: v.string(),

    id: v.optional(v.id("coupons")),

    ...fields,
  },

  handler: async (ctx, { sessionToken, id, ...data }) => {
    await requireAdmin(ctx, sessionToken);

    // Normalize coupon code

    data.code = data.code.trim().toUpperCase();

    data.title = data.title.trim();

    // Validate basic coupon details

    if (
      !/^[A-Z0-9_-]{3,32}$/.test(data.code) ||
      !data.title ||
      !Number.isFinite(data.value) ||
      data.value <= 0 ||
      (data.type === "percentage" && data.value > 100) ||
      !Number.isFinite(data.minimum) ||
      data.minimum < 0 ||
      !Number.isFinite(data.startsAt) ||
      !Number.isFinite(data.endsAt) ||
      data.endsAt <= data.startsAt
    ) {
      throw new Error("Invalid coupon details.");
    }

    // Validate maximum coupon uses

    if (
      data.maxUses !== undefined &&
      (!Number.isSafeInteger(data.maxUses) || data.maxUses < 1)
    ) {
      throw new Error("Invalid maximum uses.");
    }

    // Validate maximum discount amount

    if (
      data.maxDiscount !== undefined &&
      (!Number.isFinite(data.maxDiscount) || data.maxDiscount <= 0)
    ) {
      throw new Error("Invalid maximum discount.");
    }

    // Check duplicate coupon code

    const existing = await ctx.db
      .query("coupons")
      .withIndex("by_code", (q) => q.eq("code", data.code))
      .unique();

    if (existing && existing._id !== id) {
      throw new Error("Coupon code already exists.");
    }

    // Update existing coupon

    if (id) {
      await ctx.db.patch(id, {
        ...data,

        maxUses: data.maxUses,

        maxDiscount: data.maxDiscount,
      });

      return id;
    }

    // Create new coupon

    return await ctx.db.insert("coupons", data);
  },
});

// =====================================================
// DELETE COUPON - ADMIN
// =====================================================

export const remove = mutation({
  args: {
    sessionToken: v.string(),

    id: v.id("coupons"),
  },

  handler: async (ctx, { sessionToken, id }) => {
    await requireAdmin(ctx, sessionToken);

    await ctx.db.delete(id);
  },
});

// =====================================================
// PUBLIC HOMEPAGE SALE OFFERS
// =====================================================

export const publicOffers = query({
  args: {},

  handler: async (ctx) => {
    const coupons = await ctx.db.query("coupons").collect();

    return coupons
      .filter((coupon) => coupon.active && coupon.showOnHome)
      .map(
        ({
          code,
          title,
          description,
          type,
          value,
          minimum,
          startsAt,
          endsAt,
        }) => ({
          code,
          title,
          description,
          type,
          value,
          minimum,
          startsAt,
          endsAt,
        })
      );
  },
});

// =====================================================
// VALIDATE COUPON - CHECKOUT PREVIEW
// =====================================================

export const preview = query({
  args: {
    sessionId: v.string(),

    code: v.string(),
  },

  handler: async (ctx, { sessionId, code }) => {
    // Get customer delivery address

    const address = await ctx.db
      .query("addresses")
      .withIndex("by_session", (q) => q.eq("sessionId", sessionId))
      .first();

    // Get customer cart

    const cart = await ctx.db
      .query("cart")
      .withIndex("by_session", (q) => q.eq("sessionId", sessionId))
      .collect();

    const items = [];

    // Get actual product prices from database

    for (const row of cart) {
      const product = await ctx.db.get(row.productId);

      // Validate product and quantity

      if (
        !product ||
        !product.isActive ||
        !Number.isSafeInteger(row.quantity) ||
        row.quantity < 1
      ) {
        return {
          valid: false,

          message: "Cart changed. Please review it.",
        };
      }

      items.push({
        productId: product._id,

        price: product.price,

        quantity: row.quantity,
      });
    }

    // Calculate and validate coupon discount

    return priceCoupon(ctx, code, items, address?.mobile, sessionId);
  },
});
