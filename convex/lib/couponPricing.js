export async function priceCoupon(ctx, rawCode, items, mobile, sessionId) {
  const fail = (message) => ({
    valid: false,
    message,
  });

  const code = rawCode.trim().toUpperCase();

  const c = await ctx.db
    .query("coupons")
    .withIndex("by_code", (q) => q.eq("code", code))
    .unique();

  const now = Date.now();

  // =====================================================
  // COUPON STATUS AND EXPIRY
  // =====================================================

  if (!c || !c.active || now < c.startsAt || now >= c.endsAt) {
    return fail("Coupon is invalid or expired.");
  }

  // =====================================================
  // CALCULATE SUBTOTAL IN PAISE
  // =====================================================

  const subtotal = items.reduce(
    (n, i) => n + Math.round(i.price * 100) * i.quantity,
    0
  );

  // =====================================================
  // MINIMUM ORDER VALIDATION
  // =====================================================

  if (subtotal < Math.round(c.minimum * 100)) {
    return fail(`Minimum order ₹${c.minimum} required.`);
  }

  // =====================================================
  // SELECTED PRODUCTS VALIDATION
  // =====================================================

  const eligible = items
    .filter((i) => !c.productIds?.length || c.productIds.includes(i.productId))
    .reduce((n, i) => n + Math.round(i.price * 100) * i.quantity, 0);

  if (!eligible) {
    return fail("No eligible products in your bag.");
  }

  // =====================================================
  // ADVANCED COUPON RESTRICTIONS
  // =====================================================

  if (c.maxUses || c.firstOrderOnly || c.oncePerCustomer) {
    const orders = await ctx.db.query("orders").collect();

    const committed = orders.filter(
      (o) =>
        o.paymentStatus === "paid" ||
        (o.paymentStatus === "pending" &&
          o.stockReserved &&
          o.stockReservationExpiresAt > now &&
          o.sessionId !== sessionId)
    );

    // Maximum coupon uses

    if (
      c.maxUses &&
      committed.filter((o) => o.couponCode === code).length >= c.maxUses
    ) {
      return fail("Coupon usage limit reached.");
    }

    // Customer-specific restrictions

    if (c.firstOrderOnly || c.oncePerCustomer) {
      const normalize = (n) =>
        String(n || "")
          .replace(/\D/g, "")
          .slice(-10);

      if (!normalize(mobile)) {
        return fail("Delivery mobile number required.");
      }

      const own = committed.filter(
        (o) => normalize(o.mobile) === normalize(mobile)
      );

      // First order only

      if (c.firstOrderOnly && own.length) {
        return fail("Available for first orders only.");
      }

      // One use per customer

      if (c.oncePerCustomer && own.some((o) => o.couponCode === code)) {
        return fail("Coupon already used.");
      }
    }
  }

  // =====================================================
  // FINAL COUPON DISCOUNT
  // =====================================================

  const discount = Math.min(
    eligible,

    c.maxDiscount === undefined ? eligible : Math.round(c.maxDiscount * 100),

    c.type === "fixed"
      ? Math.round(c.value * 100)
      : Math.round((eligible * c.value) / 100)
  );

  return {
    valid: true,
    code,
    discount: discount / 100,
  };
}
