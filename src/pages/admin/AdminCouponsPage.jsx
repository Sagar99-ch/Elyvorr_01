import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { useAdminSessionToken } from "../../hooks/useAdminSessionToken";
const empty = {
  maxUses: "",
  maxDiscount: "",
  productIds: [],
  firstOrderOnly: false,
  oncePerCustomer: false,
  code: "",
  title: "",
  description: "",
  type: "percentage",
  value: "",
  minimum: "0",
  startsAt: "",
  endsAt: "",
  active: false,
  showOnHome: false,
};
const localDate = (n) => {
  const d = new Date(n);
  return new Date(n - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const input =
  "w-full rounded-xl border border-[#E8E2D8] bg-[#FAF8F4] px-4 py-3 text-sm";
export default function AdminCouponsPage() {
  const sessionToken = useAdminSessionToken();
  const list = useMutation(api.coupons.list),
    save = useMutation(api.coupons.save),
    remove = useMutation(api.coupons.remove);
  const orders = useQuery(
    api.orders.getAllOrders,
    sessionToken ? { sessionToken } : "skip"
  );
  const products = useQuery(api.products.getAll);
  const usage = new Map();
  for (const order of orders || []) {
    if (order.paymentStatus?.toLowerCase() !== "paid" || !order.couponCode)
      continue;
    const key = order.couponCode.toUpperCase();
    const current = usage.get(key) || { count: 0, paise: 0 };
    current.count++;
    current.paise += Math.round((order.couponDiscount || 0) * 100);
    usage.set(key, current);
  }
  const [rows, setRows] = useState([]),
    [form, setForm] = useState(empty),
    [id, setId] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const refresh = async () => setRows(await list({ sessionToken }));
  useEffect(() => {
    if (sessionToken) refresh().catch((e) => setError(e.message));
  }, [sessionToken]);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const run = async (fn) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-7 text-[#181818]">
      <header>
        <p className="text-xs uppercase tracking-[3px] text-[#B99554]">
          Marketing
        </p>
        <h1 className="mt-2 font-serif text-4xl font-bold sm:text-5xl">
          Offers & Coupons
        </h1>
        <p className="mt-3 text-[#777]">
          Manage seasonal campaigns and coupon codes.
        </p>
      </header>
      <form
        className="rounded-3xl border border-[#E8E2D8] bg-white p-5 sm:p-8"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            await save({
              sessionToken,
              ...(id ? { id } : {}),
              ...form,
              maxUses: form.maxUses === "" ? undefined : Number(form.maxUses),
              maxDiscount:
                form.maxDiscount === "" ? undefined : Number(form.maxDiscount),
              value: Number(form.value),
              minimum: Number(form.minimum),
              startsAt: new Date(form.startsAt).getTime(),
              endsAt: new Date(form.endsAt).getTime(),
            });
            setForm(empty);
            setId(null);
          });
        }}
      >
        <h2 className="mb-5 font-serif text-2xl font-semibold">
          {id ? "Edit coupon" : "Create coupon"}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {[
            ["maxUses", "Maximum uses (optional)", "number"],
            ["maxDiscount", "Maximum discount ₹ (optional)", "number"],
            ["code", "Coupon code", "text"],
            ["title", "Sale title", "text"],
            ["description", "Sale description", "text"],
            ["value", "Discount value", "number"],
            ["minimum", "Minimum order (₹)", "number"],
            ["startsAt", "Starts at", "datetime-local"],
            ["endsAt", "Ends at", "datetime-local"],
          ].map(([k, label, type]) => (
            <label key={k} className="space-y-2 text-sm text-[#666]">
              <span>{label}</span>
              <input
                className={input}
                type={type}
                step={type === "number" ? "0.01" : undefined}
                required={
                  !["description", "maxUses", "maxDiscount"].includes(k)
                }
                value={form[k]}
                onChange={(e) => set(k, e.target.value)}
              />
            </label>
          ))}
          <label className="space-y-2 text-sm text-[#666]">
            Discount type
            <select
              className={input}
              value={form.type}
              onChange={(e) => set("type", e.target.value)}
            >
              <option value="percentage">Percentage (%)</option>
              <option value="fixed">Fixed amount (₹)</option>
            </select>
          </label>
        </div>
        <div className="mt-5 space-y-2 text-sm text-[#666]">
          <p>Applicable products (none selected = all products)</p>
          {(products || []).map((p) => (
            <label key={p._id} className="block">
              <input
                type="checkbox"
                className="mr-2 accent-[#A6813F]"
                checked={form.productIds.includes(p._id)}
                onChange={(e) =>
                  set(
                    "productIds",
                    e.target.checked
                      ? [...form.productIds, p._id]
                      : form.productIds.filter((id) => id !== p._id)
                  )
                }
              />
              {p.name}
            </label>
          ))}
        </div>
        <div className="my-5 flex flex-wrap gap-5 text-sm">
          {[
            ["firstOrderOnly", "First order only"],
            ["oncePerCustomer", "One use per mobile number"],
            ["active", "Active"],
            ["showOnHome", "Show on homepage"],
          ].map(([k, l]) => (
            <label key={k}>
              <input
                type="checkbox"
                className="mr-2 accent-[#A6813F]"
                checked={form[k]}
                onChange={(e) => set(k, e.target.checked)}
              />
              {l}
            </label>
          ))}
        </div>
        <p className="mb-4 text-xs text-[#777]">
          Active coupons can be redeemed during checkout.
        </p>
        <button
          disabled={busy}
          className="rounded-xl bg-[#181818] px-6 py-3 text-sm text-white"
        >
          {id ? "Save changes" : "Create coupon"}
        </button>
        {id && (
          <button
            type="button"
            className="ml-4 text-sm"
            onClick={() => {
              setId(null);
              setForm(empty);
            }}
          >
            Cancel
          </button>
        )}
        {error && (
          <p role="alert" className="mt-4 text-sm text-red-600">
            {error}
          </p>
        )}
      </form>
      <div className="overflow-x-auto rounded-3xl border border-[#E8E2D8] bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-[#FAF8F4] text-xs uppercase text-[#777]">
            <tr>
              {[
                "Coupon",
                "Discount",
                "Ends",
                "Status",
                "Paid uses",
                "Discount given",
                "Actions",
              ].map((x) => (
                <th key={x} className="p-4">
                  {x}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c._id} className="border-t border-[#E8E2D8]">
                <td className="p-4 font-semibold">
                  {c.code}
                  <p className="font-normal text-[#777]">{c.title}</p>
                </td>
                <td className="p-4">
                  {c.type === "fixed" ? `₹${c.value}` : `${c.value}%`}
                </td>
                <td className="p-4 whitespace-nowrap">
                  {new Date(c.endsAt).toLocaleDateString("en-IN")}
                </td>
                <td className="p-4">
                  {!c.active
                    ? "Inactive"
                    : Date.now() >= c.endsAt
                      ? "Expired"
                      : Date.now() < c.startsAt
                        ? "Scheduled"
                        : "Active"}
                </td>
                <td className="p-4 tabular-nums">
                  {orders === undefined ? "—" : usage.get(c.code)?.count || 0}
                </td>
                <td className="p-4 whitespace-nowrap tabular-nums">
                  {orders === undefined
                    ? "—"
                    : `₹${((usage.get(c.code)?.paise || 0) / 100).toFixed(2)}`}
                </td>
                <td className="p-4 whitespace-nowrap">
                  <button
                    disabled={busy}
                    className="mr-4 text-[#A6813F]"
                    onClick={() => {
                      setId(c._id);
                      setForm(
                        Object.fromEntries(
                          Object.keys(empty).map((k) => [
                            k,
                            k === "startsAt" || k === "endsAt"
                              ? localDate(c[k])
                              : (c[k] ?? empty[k]),
                          ])
                        )
                      );
                    }}
                  >
                    Edit
                  </button>
                  <button
                    disabled={busy}
                    className="text-red-600"
                    onClick={() => {
                      if (confirm("Delete this coupon?"))
                        run(() => remove({ sessionToken, id: c._id }));
                    }}
                  >
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <p className="p-6 text-sm text-[#777]">No coupons created yet.</p>
        )}
      </div>
    </div>
  );
}
