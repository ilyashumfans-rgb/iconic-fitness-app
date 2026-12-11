import { useEffect, useMemo, useState } from "react";
import { Copy, Loader2, Mail, MessageCircle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  MemberBillStep,
  type MemberBillInput,
} from "@/components/staff/MemberBillStep";
import { request, staffApi, type StaffMembershipPackage, type SavedSalesMemberProfile } from "@/lib/staffApi";
import { partnerApi } from "@/lib/partnerApi";
import type { PartnerMemberProfileAdvancePaymentInput } from "@workspace/api-client-react";

export type MemberProfileActionId = "transfer" | "advance" | "invoice" | "call" | "appointment" | "payment-link";
type ActionRecord = {
  memberName: string;
  mobile: string;
  email: string;
  countryCode: string;
  profile: SavedSalesMemberProfile | null;
  gymId: number;
  branchName: string;
  branchAddress: string;
  portal: "partner" | "staff";
  allowedActions?: MemberProfileActionId[];
  onSaved: (message: string) => Promise<void>;
};

const BUTTONS: { id: MemberProfileActionId; label: string }[] = [
  { id: "transfer", label: "Inter branch transfer" },
  { id: "advance", label: "Add Advance Payment" },
  { id: "invoice", label: "New Invoice" },
  { id: "call", label: "New Call" },
  { id: "appointment", label: "New Appointment" },
  { id: "payment-link", label: "Send Payment Link" },
];
const inputClass = "h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 outline-none focus:border-orange-500 focus:ring-1 focus:ring-orange-500";
const labelClass = "mb-1 block text-sm font-medium text-zinc-700";
const submitClass = "inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-[#ff6933] px-4 py-2 text-sm font-semibold text-white hover:bg-[#e85a28] disabled:cursor-not-allowed disabled:opacity-60";
const todayIst = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());

export function MemberProfileActions(props: ActionRecord) {
  const [active, setActive] = useState<MemberProfileActionId | null>(null);
  const [packages, setPackages] = useState<StaffMembershipPackage[]>([]);
  const [team, setTeam] = useState<string[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [catalogError, setCatalogError] = useState("");
  const [callOutcome, setCallOutcome] = useState<"connected" | "no_answer" | "callback" | "voicemail" | "other">("connected");
  const [callNote, setCallNote] = useState("");
  const [appointmentType, setAppointmentType] = useState("Consultation");
  const [appointmentDate, setAppointmentDate] = useState(todayIst);
  const [appointmentTime, setAppointmentTime] = useState("10:00");
  const [appointmentNote, setAppointmentNote] = useState("");
  const [advanceAmount, setAdvanceAmount] = useState("");
  const [advanceMode, setAdvanceMode] = useState<PartnerMemberProfileAdvancePaymentInput["paymentMode"]>("Cash");
  const [advanceReference, setAdvanceReference] = useState("");
  const [advanceNote, setAdvanceNote] = useState("");
  const [selectedPackage, setSelectedPackage] = useState("");
  const [startDate, setStartDate] = useState(todayIst);
  const [paymentLink, setPaymentLink] = useState("");
  const [linkAmount, setLinkAmount] = useState<number | null>(null);
  const [linkNotice, setLinkNotice] = useState("");

  const salesRep = props.profile?.salesRep?.trim() ?? "";
  const canEmail = Boolean(props.email && props.profile?.mail === true);
  const canWhatsApp = props.profile?.whatsapp === true && Boolean(props.mobile.replace(/\D/g, ""));
  const phoneForWhatsApp = useMemo(() => {
    const mobile = props.mobile.replace(/\D/g, "").slice(-10);
    const code = (props.countryCode || "+91").replace(/\D/g, "");
    return mobile.length === 10 ? `${code}${mobile}` : "";
  }, [props.countryCode, props.mobile]);

  useEffect(() => {
    if (active !== "invoice" && active !== "payment-link") return;
    let alive = true;
    setCatalogLoading(true);
    setCatalogError("");
    Promise.all([
      request<StaffMembershipPackage[]>(`/crm/membership-packages?gymId=${encodeURIComponent(props.gymId)}`),
      props.portal === "staff"
        ? staffApi.memberProfiles.options()
        : partnerApi.memberProfiles.options(props.gymId),
    ]).then(([available, options]) => {
      if (!alive) return;
      setPackages(available);
      setTeam(options.team);
      setSelectedPackage((current) =>
        current && available.some((pkg) => String(pkg.id) === current)
          ? current
          : String(available[0]?.id ?? ""),
      );
    }).catch((reason: unknown) => {
      if (!alive) return;
      setPackages([]);
      setTeam([]);
      setCatalogError(reason instanceof Error ? reason.message : "Could not load branch billing options.");
    }).finally(() => {
      if (alive) setCatalogLoading(false);
    });
    return () => { alive = false; };
  }, [active, props.gymId, props.portal]);

  const open = (id: MemberProfileActionId) => {
    setActive(id);
    setError("");
    setCatalogError("");
    setLinkNotice("");
    setPaymentLink("");
    if (id === "appointment") {
      setAppointmentDate(todayIst());
      setAppointmentTime("10:00");
    }
  };
  const close = () => {
    if (working) return;
    setActive(null);
    setError("");
  };

  const saveCall = async () => {
    setWorking(true);
    setError("");
    try {
      const body = {
        gymId: props.gymId, mobile: props.mobile, memberName: props.memberName,
        outcome: callOutcome, note: callNote.trim(),
      };
      if (props.portal === "staff") {
        await staffApi.memberProfileActions.createCall(body);
      } else {
        await partnerApi.memberProfileActions.createCall(body);
      }
      await props.onSaved("Call record saved.");
      setCallNote("");
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the call record.");
    } finally {
      setWorking(false);
    }
  };

  const saveAppointment = async () => {
    setWorking(true);
    setError("");
    try {
      const body = {
        gymId: props.gymId, mobile: props.mobile, memberName: props.memberName,
        appointmentType: appointmentType.trim(), scheduledDate: appointmentDate,
        scheduledTime: appointmentTime, note: appointmentNote.trim(),
      };
      if (props.portal === "staff") {
        await staffApi.memberProfileActions.createAppointment(body);
      } else {
        await partnerApi.memberProfileActions.createAppointment(body);
      }
      await props.onSaved("Appointment saved.");
      setAppointmentNote("");
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the appointment.");
    } finally {
      setWorking(false);
    }
  };

  const saveAdvance = async () => {
    const amountInr = Number(advanceAmount);
    if (!Number.isFinite(amountInr) || amountInr <= 0) {
      setError("Enter an advance amount greater than zero.");
      return;
    }
    setWorking(true);
    setError("");
    try {
      const body = {
        gymId: props.gymId, mobile: props.mobile, memberName: props.memberName,
        amountInr, paymentMode: advanceMode, reference: advanceReference.trim(),
        note: advanceNote.trim(),
      };
      if (props.portal === "staff") {
        await staffApi.memberProfileActions.createAdvancePayment(body);
      } else {
        await partnerApi.memberProfileActions.createAdvancePayment(body);
      }
      await props.onSaved("Advance payment recorded separately from invoice payments.");
      setAdvanceAmount("");
      setAdvanceReference("");
      setAdvanceNote("");
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not record the advance payment.");
    } finally {
      setWorking(false);
    }
  };

  const saveInvoice = async (bill: MemberBillInput) => {
    setWorking(true);
    setError("");
    try {
      const result = props.portal === "staff"
        ? await staffApi.memberProfiles.saveBill({ ...bill, gymId: props.gymId })
        : await partnerApi.memberProfiles.saveBill(props.gymId, bill);
      await props.onSaved(`Invoice #${result.id} saved. Total due: ₹${result.pendingInr.toLocaleString("en-IN")}.`);
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the invoice.");
    } finally {
      setWorking(false);
    }
  };

  const createPaymentLink = async () => {
    if (!selectedPackage) {
      setError("Choose a membership package.");
      return;
    }
    setWorking(true);
    setError("");
    setLinkNotice("");
    try {
      const checkout = props.portal === "staff"
        ? await staffApi.enrollments.createGymMembership({
            gymId: props.gymId,
            packageId: Number(selectedPackage),
            name: props.memberName,
            mobile: props.mobile,
            ...(props.email ? { email: props.email } : {}),
            startDate,
          })
        : await partnerApi.createMemberEnrollment({
            gymId: props.gymId,
            packageId: Number(selectedPackage),
            name: props.memberName,
            mobile: props.mobile,
            ...(props.email ? { email: props.email } : {}),
            startDate,
            whatsappOptIn: canWhatsApp,
          });
      setPaymentLink(checkout.paymentUrl);
      setLinkAmount(checkout.amountInr);
      setLinkNotice("Payment link created. Share it promptly; provider links may expire quickly.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create the payment link.");
    } finally {
      setWorking(false);
    }
  };

  const copyLink = async () => {
    if (!paymentLink) return;
    try {
      await navigator.clipboard.writeText(paymentLink);
      setLinkNotice("Payment link copied.");
    } catch {
      setError("Could not copy the link. Select and copy it from the field.");
    }
  };

  const shareEmail = () => {
    if (!canEmail || !paymentLink) return;
    const body = `Hello ${props.memberName},\n\nUse this secure link to pay for your membership at ${props.branchName}: ${paymentLink}`;
    window.location.href = `mailto:${encodeURIComponent(props.email)}?subject=${encodeURIComponent("Iconic Fitness membership payment")}&body=${encodeURIComponent(body)}`;
    setLinkNotice("Email draft opened. Review and send it from your email app.");
  };

  const shareWhatsApp = () => {
    if (!canWhatsApp || !phoneForWhatsApp || !paymentLink) return;
    const message = `Hello ${props.memberName}, use this secure link to pay for your membership at ${props.branchName}: ${paymentLink}`;
    window.open(`https://wa.me/${phoneForWhatsApp}?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
    setLinkNotice("WhatsApp opened. Review and send the message.");
  };

  const selected = packages.find((pkg) => String(pkg.id) === selectedPackage);
  const title = BUTTONS.find((button) => button.id === active)?.label ?? "";

  return (
    <>
      <div className="mp-actions">
        {BUTTONS.filter(({ id }) => !props.allowedActions || props.allowedActions.includes(id)).map(({ id, label }) => (
          <button key={id} type="button" className="mp-btn" onClick={() => open(id)} data-testid={`button-member-action-${id}`}>
            {label}
          </button>
        ))}
      </div>
      <Dialog open={active !== null} onOpenChange={(next) => { if (!next) close(); }}>
        <DialogContent className="flex max-h-[92vh] flex-col overflow-y-auto bg-white text-zinc-900 sm:max-w-3xl">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {props.memberName} · {props.mobile} · {props.branchName}
          </DialogDescription>
          {error && <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert" data-testid="status-member-action-error">{error}</p>}

          {active === "transfer" && (
            <div className="space-y-3 text-sm text-zinc-700" data-testid="panel-transfer-unavailable">
              <p>The current membership source does not provide a supported branch-transfer operation.</p>
              <p>No membership or payment records were changed. Please contact the membership-system administrator to complete a transfer.</p>
            </div>
          )}

          {active === "advance" && (
            <div className="space-y-4">
              <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                This records money received as an advance only. It does not change an invoice balance or mark an invoice paid.
              </p>
              <label><span className={labelClass}>Amount received (₹)</span><input type="number" min="0.01" step="0.01" value={advanceAmount} onChange={(event) => setAdvanceAmount(event.target.value)} className={inputClass} data-testid="input-advance-amount" /></label>
              <label><span className={labelClass}>Payment method</span><select value={advanceMode} onChange={(event) => setAdvanceMode(event.target.value as PartnerMemberProfileAdvancePaymentInput["paymentMode"])} className={inputClass} data-testid="select-advance-payment-mode">{["Cash", "Credit Card", "Debit Card", "UPI", "Bank Transfer", "Cheque", "Online", "Wallet"].map((mode) => <option key={mode}>{mode}</option>)}</select></label>
              <label><span className={labelClass}>Reference (optional)</span><input value={advanceReference} onChange={(event) => setAdvanceReference(event.target.value)} maxLength={160} className={inputClass} data-testid="input-advance-reference" /></label>
              <label><span className={labelClass}>Note (optional)</span><textarea value={advanceNote} onChange={(event) => setAdvanceNote(event.target.value)} maxLength={1000} rows={3} className={`${inputClass} h-auto py-2`} data-testid="input-advance-note" /></label>
              <button type="button" className={submitClass} onClick={() => void saveAdvance()} disabled={working} data-testid="button-save-advance">
                {working && <Loader2 className="h-4 w-4 animate-spin" />}{working ? "Saving…" : "Record advance"}
              </button>
            </div>
          )}

          {active === "call" && (
            <div className="space-y-4">
              <label><span className={labelClass}>Call outcome</span><select value={callOutcome} onChange={(event) => setCallOutcome(event.target.value as typeof callOutcome)} className={inputClass} data-testid="select-member-call-outcome"><option value="connected">Connected</option><option value="no_answer">No answer</option><option value="callback">Callback requested</option><option value="voicemail">Voicemail</option><option value="other">Other</option></select></label>
              <label><span className={labelClass}>Call note</span><textarea value={callNote} onChange={(event) => setCallNote(event.target.value)} maxLength={2000} rows={4} className={`${inputClass} h-auto py-2`} data-testid="input-member-call-note" /></label>
              <button type="button" className={submitClass} onClick={() => void saveCall()} disabled={working} data-testid="button-save-member-call">
                {working && <Loader2 className="h-4 w-4 animate-spin" />}{working ? "Saving…" : "Save call"}
              </button>
            </div>
          )}

          {active === "appointment" && (
            <div className="space-y-4">
              <label><span className={labelClass}>Appointment type</span><input value={appointmentType} onChange={(event) => setAppointmentType(event.target.value)} maxLength={100} className={inputClass} data-testid="input-appointment-type" /></label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label><span className={labelClass}>Date</span><input type="date" value={appointmentDate} onChange={(event) => setAppointmentDate(event.target.value)} className={inputClass} data-testid="input-appointment-date" /></label>
                <label><span className={labelClass}>Time (IST)</span><input type="time" value={appointmentTime} onChange={(event) => setAppointmentTime(event.target.value)} className={inputClass} data-testid="input-appointment-time" /></label>
              </div>
              <label><span className={labelClass}>Note (optional)</span><textarea value={appointmentNote} onChange={(event) => setAppointmentNote(event.target.value)} maxLength={1000} rows={3} className={`${inputClass} h-auto py-2`} data-testid="input-appointment-note" /></label>
              <button type="button" className={submitClass} onClick={() => void saveAppointment()} disabled={working || !appointmentType.trim() || !appointmentDate || !appointmentTime} data-testid="button-save-member-appointment">
                {working && <Loader2 className="h-4 w-4 animate-spin" />}{working ? "Saving…" : "Save appointment"}
              </button>
            </div>
          )}

          {(active === "invoice" || active === "payment-link") && (
            catalogLoading ? <div className="flex items-center gap-2 py-6 text-sm text-zinc-600"><Loader2 className="h-4 w-4 animate-spin" />Loading branch options…</div>
              : catalogError ? <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">{catalogError}</p>
                : packages.length === 0 ? <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">No billable packages are available for this branch.</p>
                  : active === "invoice" ? (
                    <div className="min-h-0 flex-1">
                      <MemberBillStep
                        key={`invoice-${props.gymId}-${props.mobile}`}
                        packages={packages}
                        branch={{ name: props.branchName, address: props.branchAddress }}
                        memberName={props.memberName}
                        mobile={props.mobile}
                        salesRep={salesRep}
                        salesRepOptions={team}
                        defaultPackageId={selected ? selected.id : null}
                        defaultStartDate={todayIst()}
                        invoiceDate={todayIst()}
                        saving={working}
                        error={null}
                        onBack={close}
                        onSave={(bill) => void saveInvoice(bill)}
                        lookupEmployeeDiscount={props.portal === "staff" ? staffApi.memberProfiles.employeeDiscount : partnerApi.memberProfiles.employeeDiscount}
                        saveLabel="Save invoice"
                        cancelLabel="Cancel"
                      />
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <label><span className={labelClass}>Membership package</span><select value={selectedPackage} onChange={(event) => setSelectedPackage(event.target.value)} className={inputClass} data-testid="select-payment-link-package"><option value="">Choose a package</option>{packages.map((pkg) => <option key={pkg.id} value={pkg.id}>{pkg.name} · ₹{pkg.amountInr.toLocaleString("en-IN")} · {pkg.duration}</option>)}</select></label>
                      <label><span className={labelClass}>Membership start date</span><input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} className={inputClass} data-testid="input-payment-link-start-date" /></label>
                      {paymentLink ? (
                        <>
                          <p className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900" role="status" data-testid="status-payment-link-created">
                            Link created for ₹{(linkAmount ?? selected?.amountInr ?? 0).toLocaleString("en-IN")}. {linkNotice}
                          </p>
                          <label><span className={labelClass}>Secure payment link</span><input readOnly value={paymentLink} className={inputClass} onFocus={(event) => event.currentTarget.select()} data-testid="input-created-payment-link" /></label>
                          <div className="flex flex-wrap gap-2">
                            <button type="button" className={submitClass} onClick={() => void copyLink()} data-testid="button-copy-payment-link"><Copy className="h-4 w-4" />Copy link</button>
                            <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium disabled:opacity-50" onClick={shareEmail} disabled={!canEmail} title={canEmail ? "Open a prefilled email draft" : "A saved email address and recorded Mail preference are required"} data-testid="button-share-payment-link-email"><Mail className="h-4 w-4" />Email draft</button>
                            <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium disabled:opacity-50" onClick={shareWhatsApp} disabled={!canWhatsApp || !phoneForWhatsApp} title={canWhatsApp ? "Open a prefilled WhatsApp message" : "Recorded WhatsApp preference is required"} data-testid="button-share-payment-link-whatsapp"><MessageCircle className="h-4 w-4" />WhatsApp</button>
                          </div>
                          {!canEmail && !canWhatsApp && <p className="text-sm text-zinc-600">No recorded Mail or WhatsApp consent is available, so only copying the link is enabled.</p>}
                        </>
                      ) : (
                        <>
                          <p className="text-sm text-zinc-600">The secure provider link is created only after you submit. Payment is not collected here.</p>
                          <button type="button" className={submitClass} onClick={() => void createPaymentLink()} disabled={working || !selectedPackage || !startDate} data-testid="button-create-payment-link">
                            {working && <Loader2 className="h-4 w-4 animate-spin" />}{working ? "Creating…" : "Create payment link"}
                          </button>
                        </>
                      )}
                      {linkNotice && !paymentLink && <p className="text-sm text-zinc-600">{linkNotice}</p>}
                    </div>
                  )
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

