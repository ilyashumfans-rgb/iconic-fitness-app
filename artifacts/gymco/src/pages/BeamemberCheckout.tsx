import { useState, type ChangeEvent } from "react";
import { useUser } from "@clerk/react";
import { useQueryClient } from "@tanstack/react-query";
import { useForm, type FieldErrors } from "react-hook-form";
import {
  getGetMyIconicRewardsQueryKey,
  useCreateElectronicCityMembershipBooking,
  useGetMyIconicRewards,
  useGetElectronicCityMembershipPlans,
  usePreviewCoupon,
} from "@workspace/api-client-react";
import { CalendarCheck, CreditCard, MapPin, ShieldCheck } from "lucide-react";
import { Form } from "@/components/ui/form";
import { kolkataDayKey } from "@/lib/enquiryFilters";
import "./BeamemberCheckout.css";

type CheckoutDetails = {
  name: string;
  mobile: string;
  email: string;
  gender: "male" | "female" | "other" | "";
  startDate: string;
};

const steps = ["Select a Service", "Personal Details", "Select Start Date"];
const today = kolkataDayKey(new Date()) ?? new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());

function formatRupees(amount: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);
}

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export default function BeamemberCheckout() {
  const { isLoaded, isSignedIn } = useUser();
  const queryClient = useQueryClient();
  const [step, setStep] = useState(0);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const form = useForm<CheckoutDetails>({
    mode: "onTouched",
    defaultValues: {
      name: "",
      mobile: "",
      email: "",
      gender: "",
      startDate: "",
    },
  });
  const details = form.watch();
  const [couponCode, setCouponCode] = useState("");
  const [appliedCouponCode, setAppliedCouponCode] = useState("");
  const [couponDiscount, setCouponDiscount] = useState(0);
  const [couponMessage, setCouponMessage] = useState("");
  const [formError, setFormError] = useState("");
  const [useIconicRewards, setUseIconicRewards] = useState(false);

  const plansQuery = useGetElectronicCityMembershipPlans();
  const iconicRewardsQuery = useGetMyIconicRewards({
    query: {
      enabled: isLoaded && !!isSignedIn,
      queryKey: getGetMyIconicRewardsQueryKey(),
      retry: false,
    },
  });
  const previewCoupon = usePreviewCoupon();
  const createBooking = useCreateElectronicCityMembershipBooking();
  const plans = plansQuery.data?.plans ?? [];
  const visiblePlans = plans.filter((plan, index, allPlans) =>
    plan.durationDays === 450 &&
    allPlans.findIndex((candidate) =>
      candidate.durationDays === 450 &&
      candidate.name.trim().toLowerCase() === plan.name.trim().toLowerCase() &&
      candidate.serviceName.trim().toLowerCase() === plan.serviceName.trim().toLowerCase() &&
      candidate.description.trim().toLowerCase() === plan.description.trim().toLowerCase() &&
      candidate.amountInr === plan.amountInr &&
      candidate.originalPriceInr === plan.originalPriceInr &&
      candidate.badge.trim().toLowerCase() === plan.badge.trim().toLowerCase(),
    ) === index,
  );
  const selectedPlan = visiblePlans.find((plan) => plan.id === selectedPlanId);
  const afterCoupon = Math.max(0, (selectedPlan?.amountInr ?? 0) - couponDiscount);
  const maxIconicDiscountInr = Math.min(
    Math.floor(afterCoupon * 0.2),
    Math.max(0, afterCoupon - 1),
  );
  const iconicRewardsPointsToRedeem = Math.floor(
    Math.min(
      iconicRewardsQuery.data?.pointsAvailable ?? 0,
      maxIconicDiscountInr * 10,
    ) / 10,
  ) * 10;
  const iconicRewardsDiscountInr = iconicRewardsPointsToRedeem / 10;
  const finalAmount = Math.max(
    0,
    afterCoupon - (useIconicRewards ? iconicRewardsDiscountInr : 0),
  );

  const setField = (field: keyof CheckoutDetails, value: string) => {
    form.setValue(field, value as never, {
      shouldDirty: true,
      shouldValidate: form.formState.isSubmitted,
    });
    setFormError("");
  };

  const registerField = (
    field: keyof CheckoutDetails,
    rules?: Parameters<typeof form.register>[1],
  ) => {
    const registered = form.register(field, rules);
    return {
      ...registered,
      onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        void registered.onChange(event);
        setFormError("");
      },
    };
  };

  const handleInvalid = (errors: FieldErrors<CheckoutDetails>) => {
    const firstError = Object.values(errors).find((error) => error?.message)?.message;
    setFormError(typeof firstError === "string" ? firstError : "Please complete the required fields.");
  };

  const goToDetails = (planId: string) => {
    setSelectedPlanId(planId);
    setCouponCode("");
    setAppliedCouponCode("");
    setCouponDiscount(0);
    setCouponMessage("");
    setFormError("");
    setUseIconicRewards(false);
    setStep(1);
  };

  const continueToDate = async () => {
    const valid = await form.trigger(["name", "mobile", "email", "gender"]);
    if (!valid) {
      handleInvalid(form.formState.errors);
      return;
    }
    setFormError("");
    setStep(2);
  };

  const applyCoupon = async () => {
    if (!selectedPlan || !couponCode.trim()) {
      setCouponMessage("Enter a coupon code first.");
      return;
    }
    setCouponMessage("");
    try {
      const result = await previewCoupon.mutateAsync({
        data: {
          code: couponCode.trim(),
          amountInr: selectedPlan.amountInr,
          kind: "package",
          mobile: details.mobile.replace(/\D/g, "") || undefined,
        },
      });
      if (result.valid) {
        const validatedCode = result.code ?? couponCode.trim();
        setCouponCode(validatedCode);
        setAppliedCouponCode(validatedCode);
        setCouponDiscount(result.discountInr ?? 0);
        setCouponMessage(result.description || "Coupon applied.");
      } else {
        setAppliedCouponCode("");
        setCouponDiscount(0);
        setCouponMessage(result.error || "This coupon could not be applied.");
      }
    } catch (error) {
      setAppliedCouponCode("");
      setCouponDiscount(0);
      setCouponMessage(errorMessage(error, "We couldn't check this code. Try again."));
    }
  };

  const cancelCoupon = () => {
    setCouponCode("");
    setAppliedCouponCode("");
    setCouponDiscount(0);
    setCouponMessage("");
  };

  const submitBooking = async (values: CheckoutDetails) => {
    if (!selectedPlan) {
      setFormError("Choose a membership plan to continue.");
      setStep(0);
      return;
    }
    setFormError("");
    try {
      const booking = await createBooking.mutateAsync({
        data: {
          planId: selectedPlan.id,
          name: values.name.trim(),
          mobile: values.mobile.replace(/\D/g, ""),
          email: values.email.trim(),
          gender: values.gender as "male" | "female" | "other",
          startDate: values.startDate,
          ...(appliedCouponCode ? { couponCode: appliedCouponCode } : {}),
          ...(useIconicRewards && iconicRewardsPointsToRedeem > 0
            ? { iconicRewardPoints: iconicRewardsPointsToRedeem }
            : {}),
        },
      });
      if (useIconicRewards) {
        void queryClient.invalidateQueries({
          queryKey: getGetMyIconicRewardsQueryKey(),
        });
      }
      if (booking.paymentUrl) {
        window.location.assign(booking.paymentUrl);
      } else {
        setFormError("Your booking was created, but a payment link was not returned. Please contact the branch.");
      }
    } catch (error) {
      setFormError(errorMessage(error, "We couldn't create your booking. Please try again."));
    }
  };

  return (
    <Form {...form}>
      <div className="beamember">
        <section className="beamember-intro" aria-labelledby="beamember-intro-title">
          <h1 id="beamember-intro-title" data-testid="text-member-heading">Pre-sales offer: <span>Multiclub 15-month memberships</span></h1>
          <p data-testid="text-member-intro">Choose your Electronic City membership and the date you’d like to start.</p>
        </section>
       {step === 0 && (
         <div className="beamember-book-heading" data-testid="text-book-membership">
           <CalendarCheck size={16} /> Book your membership
         </div>
       )}
       <section className="beamember-checkout" aria-label="Iconic Fitness membership checkout">
        <h1 className="beamember-title" data-testid="text-checkout-title">Services and Fee</h1>

        <div className="beamember-location" data-testid="text-fixed-branch">
          <div>
            <span className="beamember-location-label">CITY</span>
            <strong>Bengaluru</strong>
          </div>
          <div>
            <span className="beamember-location-label">BRANCH</span>
            <strong><MapPin size={14} /> Electronic City</strong>
          </div>
        </div>

        <nav className="beamember-tabs" aria-label="Membership checkout steps" data-testid="status-checkout-progress">
          {steps.map((label, index) => (
            <button
              type="button"
              key={label}
              className={`beamember-tab ${step === index ? "is-active" : ""} ${step > index ? "is-complete" : ""}`}
              aria-current={step === index ? "step" : undefined}
              disabled={index > step}
              onClick={() => {
                if (index < step) {
                  setStep(index);
                  setFormError("");
                }
              }}
              data-testid={`tab-step-${index + 1}`}
            >
              <span className="beamember-tab-number">{index + 1}</span>
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className={`beamember-content ${step === 0 ? "is-service-selection" : ""}`}>
          {plansQuery.isLoading ? (
            <div className="beamember-loading" role="status" data-testid="status-plans-loading">
              <div className="beamember-skeleton beamember-skeleton-title" />
              <div className="beamember-skeleton" />
              <div className="beamember-skeleton" />
              <div className="beamember-skeleton" />
              <span>Loading available memberships…</span>
            </div>
          ) : plansQuery.isError ? (
            <div className="beamember-state" role="alert" data-testid="status-plans-error">
              <h2>Memberships couldn’t load</h2>
              <p>{errorMessage(plansQuery.error, "We couldn't load current plans.")}</p>
              <button type="button" className="beamember-action" onClick={() => void plansQuery.refetch()} data-testid="button-retry-plans">
                Try again
              </button>
            </div>
          ) : visiblePlans.length === 0 ? (
            <div className="beamember-state" role="status" data-testid="status-plans-empty">
              <h2>No 15-month offer available</h2>
              <p>Please check back soon for the Multiclub presale membership at Electronic City.</p>
            </div>
          ) : (
            <>
              {step === 0 && (
                <div className="beamember-stage" key="services">
                  <div className="beamember-table-head sr-only">
                    <span>Service</span>
                    <span>Fee</span>
                    <span aria-label="Choose service" />
                  </div>
                  <div className="beamember-service-list" data-testid="list-membership-services">
                    {visiblePlans.map((plan) => (
                      <article className="beamember-service-row" key={plan.id} data-testid={`row-service-${plan.id}`}>
                        <div className="beamember-service-description">
                          <strong data-testid={`text-plan-name-${plan.id}`}>{plan.name}</strong>
                          <span data-testid={`text-plan-service-${plan.id}`}>{plan.serviceName}</span>
                          {plan.description && (
                            <small className="beamember-plan-details" data-testid={`text-plan-description-${plan.id}`}>
                              {plan.badge ? `${plan.badge} · ` : ""}{plan.description}
                            </small>
                          )}
                          <small className="beamember-duration" data-testid={`text-plan-duration-${plan.id}`}>
                            {plan.durationDays} days
                          </small>
                        </div>
                        <strong className="beamember-fee" data-testid={`text-plan-price-${plan.id}`}>
                          {formatRupees(plan.amountInr)}
                          {plan.originalPriceInr > plan.amountInr && (
                            <small className="beamember-original-fee" data-testid={`text-plan-original-price-${plan.id}`}>
                              <s>{formatRupees(plan.originalPriceInr)}</s>
                            </small>
                          )}
                        </strong>
                        <button
                          type="button"
                          className="beamember-book"
                          onClick={() => goToDetails(plan.id)}
                          data-testid={`button-book-plan-${plan.id}`}
                        >
                          Book
                        </button>
                      </article>
                    ))}
                  </div>
                  {formError && <p className="beamember-form-error" role="alert" data-testid="status-form-error">{formError}</p>}
                </div>
              )}

              {step === 1 && (
                <div className="beamember-stage" key="personal-details">
                  <div className="beamember-personal-form">
                    <label className="beamember-field">
                      <span>Full name <b>*</b></span>
                      <input
                        autoComplete="name"
                        placeholder="Enter your name"
                        aria-invalid={!!form.formState.errors.name}
                        {...registerField("name", {
                          required: "Enter your full name.",
                          minLength: { value: 2, message: "Enter your full name." },
                        })}
                        data-testid="input-name"
                      />
                    </label>
                    <label className="beamember-field">
                      <span>Mobile number <b>*</b></span>
                      <div className="beamember-phone">
                        <span className="beamember-country-code">+91</span>
                        <input
                          type="tel"
                          inputMode="numeric"
                          autoComplete="tel-national"
                          maxLength={10}
                          placeholder="10-digit mobile number"
                          aria-invalid={!!form.formState.errors.mobile}
                          {...registerField("mobile", {
                            required: "Enter a valid 10-digit mobile number.",
                            validate: (value) => /^\d{10}$/.test(value.replace(/\D/g, "")) || "Enter a valid 10-digit mobile number.",
                          })}
                          onChange={(event) => setField("mobile", event.target.value.replace(/\D/g, "").slice(0, 10))}
                          data-testid="input-mobile"
                        />
                      </div>
                    </label>
                    <label className="beamember-field">
                      <span>Email address <b>*</b></span>
                      <input
                        type="email"
                        autoComplete="email"
                        placeholder="Email address"
                        aria-invalid={!!form.formState.errors.email}
                        {...registerField("email", {
                          required: "Enter a valid email address.",
                          pattern: { value: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, message: "Enter a valid email address." },
                        })}
                        data-testid="input-email"
                      />
                    </label>
                    <fieldset className="beamember-gender">
                      <legend>Gender <b>*</b></legend>
                      {(["male", "female", "other"] as const).map((gender) => (
                        <label key={gender} className="beamember-gender-option">
                          <input
                            type="radio"
                            value={gender}
                            {...form.register("gender", { required: "Select your gender." })}
                            data-testid={`radio-gender-${gender}`}
                          />
                          <span>{gender === "male" ? "Male" : gender === "female" ? "Female" : "Other"}</span>
                        </label>
                      ))}
                    </fieldset>
                  </div>
                  {formError && <p className="beamember-form-error" role="alert" data-testid="status-form-error">{formError}</p>}
                  <div className="beamember-next-wrap">
                    <button type="button" className="beamember-action" onClick={continueToDate} data-testid="button-continue-details">Next</button>
                  </div>
                </div>
              )}

              {step === 2 && (
                <form className="beamember-stage" key="payment" onSubmit={form.handleSubmit(submitBooking, handleInvalid)}>
                  <div className="beamember-summary-table" data-testid="panel-order-summary">
                    <div className="beamember-summary-row">
                      <strong>Description</strong>
                      <span data-testid="text-summary-plan">{selectedPlan?.name ?? "Membership"}</span>
                    </div>
                    <label className="beamember-summary-row beamember-date-row">
                      <strong>Service Start Date <b>*</b></strong>
                      <input
                        type="date"
                        min={today}
                        aria-invalid={!!form.formState.errors.startDate}
                        {...registerField("startDate", {
                          required: "Choose a valid membership start date.",
                          validate: (value) => value >= today || "Choose a valid membership start date.",
                        })}
                        data-testid="input-start-date"
                      />
                    </label>
                    <div className="beamember-summary-row">
                      <strong>Full Amount</strong>
                      <span data-testid="text-summary-price">{selectedPlan ? formatRupees(selectedPlan.amountInr) : "—"}</span>
                    </div>
                    {couponDiscount > 0 && (
                      <div className="beamember-summary-row beamember-discount-row" data-testid="text-coupon-discount">
                        <strong>Coupon discount</strong>
                        <span>−{formatRupees(couponDiscount)}</span>
                      </div>
                    )}
                    {useIconicRewards && iconicRewardsDiscountInr > 0 && (
                      <div className="beamember-summary-row beamember-discount-row" data-testid="text-iconic-rewards-discount">
                        <strong>ICONIC REWARDS points</strong>
                        <span>−{formatRupees(iconicRewardsDiscountInr)}</span>
                      </div>
                    )}
                  </div>

                  {isLoaded && isSignedIn && iconicRewardsQuery.data?.pointsAvailable ? (
                    <label className="beamember-rewards-option" data-testid="option-iconic-rewards">
                      <input
                        type="checkbox"
                        checked={useIconicRewards}
                        onChange={(event) => setUseIconicRewards(event.target.checked)}
                        disabled={iconicRewardsPointsToRedeem < 10}
                        data-testid="input-iconic-rewards"
                      />
                      <span>
                        <strong>Use ICONIC REWARDS points</strong>
                        <small>
                          {iconicRewardsPointsToRedeem.toLocaleString("en-IN")} points = {formatRupees(iconicRewardsDiscountInr)} off, up to 20% after coupon. The existing rupee wallet is separate.
                        </small>
                      </span>
                    </label>
                  ) : null}

                  <div className="beamember-total" data-testid="text-total-payable">
                    <span>Total Payable:</span>
                    <strong>{formatRupees(finalAmount)}</strong>
                  </div>

                  <div className="beamember-coupon">
                    <label className="beamember-coupon-input">
                      <span className="sr-only">Coupon code</span>
                      <input
                        value={couponCode}
                        onChange={(event) => {
                          setCouponCode(event.target.value.toUpperCase());
                          setAppliedCouponCode("");
                          setCouponDiscount(0);
                          setCouponMessage("");
                        }}
                        placeholder="Apply Coupon Code"
                        data-testid="input-coupon"
                      />
                    </label>
                    <button type="button" className="beamember-action beamember-coupon-button" onClick={() => void applyCoupon()} disabled={previewCoupon.isPending} data-testid="button-apply-coupon">
                      {previewCoupon.isPending ? "Checking…" : "Apply Code"}
                    </button>
                    <button type="button" className="beamember-action beamember-coupon-button beamember-cancel-code" onClick={cancelCoupon} data-testid="button-cancel-coupon">
                      Cancel Code
                    </button>
                  </div>
                  {couponMessage && <p className={`beamember-coupon-message ${couponDiscount > 0 || appliedCouponCode ? "is-success" : ""}`} role="status" data-testid="status-coupon">{couponMessage}</p>}

                  {formError && <p className="beamember-form-error" role="alert" data-testid="status-form-error">{formError}</p>}
                  <div className="beamember-pay-row">
                    <p><CreditCard size={14} /> Secure payment by Airpay</p>
                    <button type="submit" className="beamember-action beamember-pay" disabled={createBooking.isPending} data-testid="button-pay-now">
                      {createBooking.isPending ? "Preparing payment…" : `Pay Now (${formatRupees(finalAmount)})`}
                    </button>
                  </div>
                  {createBooking.isPending && <p className="beamember-pending" role="status" data-testid="status-booking-pending">Creating secure payment link…</p>}
                </form>
              )}
            </>
          )}
        </div>
        <div className="beamember-security"><ShieldCheck size={14} /> Your details are handled securely.</div>
      </section>
      </div>
    </Form>
  );
}
