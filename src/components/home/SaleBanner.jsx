import { useEffect, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { Copy, Check } from "lucide-react";

export default function SaleBanner() {
  const offers = useQuery(api.coupons.publicOffers);
  const [now, setNow] = useState(Date.now());
  const [copied, setCopied] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const offer = offers
    ?.filter((o) => o.startsAt <= now && now < o.endsAt)
    .sort((a, b) => a.endsAt - b.endsAt)[0];
  if (!offer) return null;

  const title = offer.title.trim();
  const heading = /\bis live$/i.test(title) ? title : `${title} Is Live`;
  const discount =
    offer.type === "percentage" ? `${offer.value}%` : `₹${offer.value}`;
  const isCopied = copied === offer.code;

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(offer.code);
      setCopied(offer.code);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }

  return (
    <section
      className="bg-[#F0EADD] px-4 py-4 text-center text-[#181818] sm:py-5"
      aria-label="Current sale"
    >
      <p className="text-xs uppercase text-[#77736B]">Limited Time Offer</p>
      <h2 className="mt-2 text-xl font-semibold sm:text-2xl">{heading}</h2>
      <p className="mt-2 text-sm text-[#987B43] sm:text-base">
        Enjoy an extra {discount} off your order
      </p>
      {offer.minimum > 0 && (
        <p className="mt-1 text-xs text-[#77736B]">
          On orders of ₹{offer.minimum} or more
        </p>
      )}
      <button
        type="button"
        onClick={copyCode}
        className="mt-3 inline-flex max-w-full items-center justify-center gap-2 rounded-full border border-[#D5CDBC] px-4 py-2 text-xs font-medium text-[#555] transition hover:bg-white/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#987B43]"
        aria-label={`Copy coupon ${offer.code}`}
      >
        <span className="break-all">{offer.code}</span>
        {isCopied ? (
          <Check size={15} className="shrink-0" />
        ) : (
          <Copy size={15} className="shrink-0" />
        )}
      </button>
      <p aria-live="polite" className="mt-2 text-xs text-[#77736B]">
        {isCopied
          ? "Coupon code copied!"
          : failed
            ? "Copy unavailable. Please copy the code manually."
            : "Tap to copy coupon code"}
      </p>
    </section>
  );
}
