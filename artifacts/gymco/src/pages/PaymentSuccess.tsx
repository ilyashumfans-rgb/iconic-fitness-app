import { useEffect } from "react";
import { Link } from "wouter";
import {
  ArrowUpRight,
  CircleAlert,
  CircleCheck,
  CircleX,
  LoaderCircle,
  MailCheck,
  MapPin,
} from "lucide-react";
import {
  getGetPackageBookingQueryKey,
  useGetPackageBooking,
} from "@workspace/api-client-react";

export default function PaymentSuccess() {
  const search = new URLSearchParams(window.location.search);
  const bookingIdValue = search.get("bookingId") ?? "";
  const bookingId = /^\d+$/.test(bookingIdValue) ? Number(bookingIdValue) : 0;
  const token = search.get("token") ?? "";
  const validReference =
    Number.isSafeInteger(bookingId) &&
    bookingId > 0 &&
    /^[0-9a-f]{48}$/.test(token);
  const booking = useGetPackageBooking(
    bookingId,
    { token },
    {
      query: {
        enabled: validReference,
        queryKey: getGetPackageBookingQueryKey(bookingId, { token }),
        retry: 1,
      },
    },
  );
  const isPaid = validReference && booking.data?.status === "paid";
  const paidAmount = isPaid && booking.data
    ? new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(booking.data.amountInr)
    : null;
  const isChecking = validReference && booking.isLoading;
  const paymentTitle = isPaid
    ? "Payment Successful!"
    : isChecking
      ? "Confirming payment…"
      : validReference && booking.data?.status === "pending"
        ? "Payment confirmation pending"
      : validReference && booking.data?.status === "failed"
          ? "Payment failed"
          : "Payment could not be verified";

  useEffect(() => {
    const prevTitle = document.title;
    document.title = "Payment Confirmation | Iconic Fitness";
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    return () => {
      document.title = prevTitle;
      meta.remove();
    };
  }, []);

  return (
    <main className="min-h-[100dvh] bg-[#eef1ec] px-4 py-8 sm:py-16 flex items-start sm:items-center justify-center">
      <div className="w-full max-w-3xl overflow-hidden rounded-xl border border-[#d9ddd6] bg-[#fafafa] shadow-sm">
        <section className="bg-[#18261f] px-6 py-8 sm:px-8 text-center text-white">
          {isPaid ? (
            <CircleCheck className="mx-auto h-8 w-8 text-[#b8ef6a]" strokeWidth={2} aria-hidden />
          ) : isChecking ? (
            <LoaderCircle className="mx-auto h-8 w-8 animate-spin text-white/80" aria-hidden />
          ) : booking.data?.status === "failed" ? (
            <CircleX className="mx-auto h-8 w-8 text-red-300" aria-hidden />
          ) : (
            <CircleAlert className="mx-auto h-8 w-8 text-amber-300" aria-hidden />
          )}
          <h1 className="mt-5 text-2xl font-bold" data-testid="heading-payment-confirmation">{paymentTitle}</h1>
          {isPaid ? (
            <>
              <div className="mx-auto mt-4 inline-flex min-w-48 flex-col items-center rounded-lg border border-white/20 bg-white/10 px-6 py-3" aria-live="polite">
                <span className="text-sm font-medium text-white/75">Amount paid</span>
                <strong className="mt-1 text-2xl font-bold text-[#b8ef6a]" data-testid="text-paid-amount">
                  {paidAmount}
                </strong>
              </div>
              <p className="mt-4 text-[15px] text-white/80">Welcome to Iconic Fitness</p>
              <hr className="my-8 border-white/20" />
              <h2 className="text-xl font-bold">Your fitness journey starts here.</h2>
              <p className="mx-auto mt-4 max-w-2xl text-[15px] leading-7 text-white/85">
                Your payment has been received successfully. Thank you for choosing Iconic Fitness. We’re excited to be part of your journey towards a healthier, fitter lifestyle.
              </p>
            </>
          ) : (
            <p className="mx-auto mt-4 max-w-xl text-[15px] leading-7 text-white/80" role="status" data-testid="status-payment-confirmation">
              {isChecking
                ? "We’re checking the confirmed payment record."
                : booking.data?.status === "pending"
                  ? "The payment has not been confirmed yet. If money was deducted, check again shortly."
                  : booking.data?.status === "failed"
                    ? "This purchase is not marked as paid. If money was deducted, contact Iconic Fitness with your payment reference."
                    : "This link does not contain a verifiable payment reference. Please return to your payment confirmation or contact Iconic Fitness if money was deducted."}
            </p>
          )}
        </section>

        {isPaid ? (
          <section className="px-5 py-6 sm:px-6">
            <ul className="space-y-5 px-2">
              <li className="flex gap-5">
                <MailCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#18261f]" aria-hidden />
                <div>
                  <h3 className="font-semibold text-[#18261f]">Check your registered contact details</h3>
                  <p className="mt-1 text-sm text-[#5d635f]">Your payment confirmation and membership details will be shared with you.</p>
                </div>
              </li>
              <li className="flex gap-5">
                <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-[#18261f]" aria-hidden />
                <div>
                  <h3 className="font-semibold text-[#18261f]">Get ready to train</h3>
                  <p className="mt-1 text-sm text-[#5d635f]">Visit your selected Iconic Fitness branch and get started.</p>
                </div>
              </li>
            </ul>
            <hr className="my-6 border-[#e3e5e2]" />
            <h2 className="text-lg font-semibold text-[#18261f]">Wear the Iconic spirit.</h2>
            <p className="mt-4 text-[15px] text-[#5d635f]">Explore the Iconic Fitness merchandise collection and find your training essentials.</p>
            <Link
              href="/store"
              data-testid="link-payment-success-store"
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-[#b8ef6a] px-4 py-3.5 font-semibold text-[#18261f] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18261f]/40"
            >
              Explore the Iconic Store <ArrowUpRight className="h-4 w-4" aria-hidden />
            </Link>
          </section>
        ) : validReference && !isChecking ? (
          <section className="px-5 py-6 text-center sm:px-6">
            <button
              type="button"
              onClick={() => void booking.refetch()}
              className="rounded-lg bg-[#b8ef6a] px-5 py-3 font-semibold text-[#18261f] hover:opacity-90"
              data-testid="button-refresh-payment-confirmation"
            >
              Check payment again
            </button>
          </section>
        ) : null}
      </div>
    </main>
  );
}
