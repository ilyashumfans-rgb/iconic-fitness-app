import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2, RotateCcw } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { partnerApi, type PartnerEnquiryInput } from "@/lib/partnerApi";
import { istLocalToIso, todayIst } from "./ist";

type Options = Awaited<ReturnType<typeof partnerApi.leads.options>>;

const COUNTRIES = [
  { code: "+91", label: "India (+91)" },
  { code: "+1", label: "USA / Canada (+1)" },
  { code: "+44", label: "UK (+44)" },
  { code: "+971", label: "UAE (+971)" },
  { code: "+65", label: "Singapore (+65)" },
  { code: "+61", label: "Australia (+61)" },
  { code: "+966", label: "Saudi Arabia (+966)" },
  { code: "+977", label: "Nepal (+977)" },
];
const SERVICES = ["Membership", "Personal Training", "Group Classes", "Other"] as const;
const SOURCES = ["Walk-in", "Website", "Referral", "Social Media", "Other"];
const TYPES = ["Walk-in", "Phone", "Online", "Referral"] as const;
const TRIALS = [
  { v: "none", l: "No Trial" },
  { v: "appointment", l: "Trial Appointment" },
  { v: "class", l: "Trial Class" },
  { v: "session", l: "Trial Session" },
] as const;
const TAGS = [
  { v: "cold", l: "Cold", c: "border-blue-600" },
  { v: "warm", l: "Warm", c: "border-amber-500" },
  { v: "hot", l: "Hot", c: "border-red-600" },
] as const;

type Draft = {
  gymId: string; name: string; countryCode: string; phone: string; email: string;
  gender: "" | "male" | "female"; locality: string; trialType: PartnerEnquiryInput["trialType"];
  enquiryDate: string; serviceName: string; source: string; enquiryType: string;
  assignee: string; followUp: string; callTag: "" | "cold" | "warm" | "hot"; message: string;
};

const blank = (): Draft => ({
  gymId: "", name: "", countryCode: "+91", phone: "", email: "", gender: "", locality: "",
  trialType: "none", enquiryDate: todayIst(), serviceName: "", source: "", enquiryType: "",
  assignee: "", followUp: "", callTag: "", message: "",
});

function validate(d: Draft, multiBranch: boolean, todayOnlyEnquiryDate: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  const name = d.name.trim();
  if (name.length < 2 || name.length > 120) e.name = "Enter 2–120 characters.";
  if (!/^\+\d{1,4}$/.test(d.countryCode)) e.countryCode = "Invalid code.";
  const digits = d.phone.replace(/\D/g, "");
  if (d.countryCode === "+91" ? digits.length !== 10 : digits.length < 7 || digits.length > 15)
    e.phone = d.countryCode === "+91" ? "Enter a 10-digit mobile number." : "Enter 7–15 digits.";
  if (d.email && (d.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email))) e.email = "Enter a valid email.";
  if (!d.gender) e.gender = "Select gender.";
  if (d.locality.length > 200) e.locality = "Max 200 characters.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.enquiryDate) || Number.isNaN(new Date(d.enquiryDate).getTime())) e.enquiryDate = "Pick a valid date.";
  else if (todayOnlyEnquiryDate && d.enquiryDate !== todayIst()) e.enquiryDate = "Enquiry date must be today.";
  if (!d.serviceName) e.serviceName = "Required.";
  if (!d.source) e.source = "Required.";
  if (!d.enquiryType) e.enquiryType = "Required.";
  if (multiBranch && !d.gymId) e.gymId = "Select a branch.";
  if (d.followUp && !istLocalToIso(d.followUp)) e.followUp = "Invalid date & time.";
  if (d.followUp && !d.assignee) e.assignee = "Select staff for the follow-up.";
  if (d.message.length > 250) e.message = "Max 250 characters.";
  return e;
}

function Row({ label, req, err, children, id }: { label: string; req?: boolean; err?: string; children: React.ReactNode; id?: string }): React.ReactElement {
  return (
    <div className="grid min-w-0 grid-cols-[100px_minmax(0,1fr)] sm:grid-cols-[110px_minmax(0,1fr)] items-start gap-2 [&>div]:min-w-0">
      <label htmlFor={id} className="pt-1.5 text-[13px] text-slate-700">{label}{req && <span className="text-red-600">*</span>}</label>
      <div>{children}{err && <div className="mt-0.5 text-[11px] text-red-600" data-testid={`error-${id}`}>{err}</div>}</div>
    </div>
  );
}
const H = ({ children }: { children: React.ReactNode }) => <h3 className="mb-3 text-[13px] font-bold text-slate-900">{children}</h3>;


export function AddEnquirySheet({ open, onOpenChange, onSaved, onOpenExisting, api = partnerApi.leads, lockedAssigneeValue, lockedAssigneeName, todayOnlyEnquiryDate = false }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onSaved: (id: number) => void;
  onOpenExisting: (id: number) => void;
  api?: Pick<typeof partnerApi.leads, "options" | "duplicates" | "create">;
  lockedAssigneeValue?: string;
  lockedAssigneeName?: string;
  todayOnlyEnquiryDate?: boolean;
}) {
  const [opts, setOpts] = useState<Options | null>(null);
  const [optsErr, setOptsErr] = useState<string | null>(null);
  const [optsLoading, setOptsLoading] = useState(false);
  const [d, setD] = useState<Draft>(blank);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [duplicateMatches, setDuplicateMatches] = useState<
    Awaited<ReturnType<typeof partnerApi.leads.duplicates>>
  >([]);
  const [pendingDuplicateInput, setPendingDuplicateInput] = useState<PartnerEnquiryInput | null>(null);
  const [dirty, setDirty] = useState(false);
  const inflight = useRef(false);
  const requestId = useRef<string>(crypto.randomUUID());

  const loadOpts = useCallback(() => {
    setOptsLoading(true);
    setOptsErr(null);
    api.options()
      .then((o) => {
        setOpts(o);
        if (o.branches.length === 1) setD((x) => ({ ...x, gymId: String(o.branches[0].id) }));
      })
      .catch((e) => setOptsErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setOptsLoading(false));
  }, [api]);

  useEffect(() => {
    if (open) {
      setD({ ...blank(), assignee: lockedAssigneeValue ?? "" }); setErrs({}); setSaveErr(null); setDirty(false);
      requestId.current = crypto.randomUUID();
      loadOpts();
    }
  }, [open, loadOpts, lockedAssigneeValue]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setD((x) => ({ ...x, [k]: v }));
    setDirty(true);
    setErrs(({ [k]: _drop, ...rest }) => rest);
  };

  const requestClose = (o: boolean) => {
    if (o) return onOpenChange(true);
    if (saving) return;
    if (dirty) return setConfirm(true);
    onOpenChange(false);
  };

  const branches = opts?.branches ?? [];
  const multi = branches.length > 1;

  const saveInput = async (input: PartnerEnquiryInput, duplicateConfirmed = false) => {
    if (inflight.current) return;
    inflight.current = true;
    setSaving(true);
    setSaveErr(null);
    try {
      if (!duplicateConfirmed) {
        const matches = await api.duplicates({
          gymId: input.gymId,
          countryCode: input.countryCode,
          phone: input.phone,
          email: input.email,
        });
        if (matches.length > 0) {
          setDuplicateMatches(matches);
          setPendingDuplicateInput(input);
          return;
        }
      }
      const res = await api.create({
        ...input,
        ...(duplicateConfirmed ? { duplicateConfirmed: true } : {}),
      });
      if (!res || typeof res.id !== "number") throw new Error("The server did not confirm the enquiry. Retry to check.");
      setDirty(false);
      setDuplicateMatches([]);
      setPendingDuplicateInput(null);
      onOpenChange(false);
      onSaved(res.id);
    } catch (err) {
      // requestId kept so a retry is deduplicated server-side.
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes("Potential duplicate enquiries found")) {
        try {
          const matches = await api.duplicates({
            gymId: input.gymId,
            countryCode: input.countryCode,
            phone: input.phone,
            email: input.email,
          });
          if (matches.length > 0) {
            setDuplicateMatches(matches);
            setPendingDuplicateInput(input);
          } else {
            setSaveErr(message);
          }
        } catch (lookupError) {
          setSaveErr(lookupError instanceof Error ? lookupError.message : String(lookupError));
        }
      } else {
        setSaveErr(message);
      }
    } finally {
      inflight.current = false;
      setSaving(false);
    }
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (inflight.current || !opts || branches.length === 0) return;
    const enquiryDate = todayOnlyEnquiryDate ? todayIst() : d.enquiryDate;
    const draft = { ...d, enquiryDate };
    const e = validate(draft, multi, todayOnlyEnquiryDate);
    setErrs(e);
    if (Object.keys(e).length) return;
    const input: PartnerEnquiryInput = {
      requestId: requestId.current,
      gymId: Number(draft.gymId || branches[0].id),
      name: draft.name.trim(),
      countryCode: draft.countryCode,
      phone: draft.phone.replace(/\D/g, ""),
      email: draft.email.trim(),
      gender: draft.gender as "male" | "female",
      locality: draft.locality.trim(),
      enquiryDate: draft.enquiryDate,
      serviceName: draft.serviceName as PartnerEnquiryInput["serviceName"],
      source: draft.source,
      enquiryType: draft.enquiryType as PartnerEnquiryInput["enquiryType"],
      trialType: draft.trialType,
      assignee: draft.assignee || null,
      followUpAt: draft.followUp ? istLocalToIso(draft.followUp) : null,
      callTag: draft.callTag || null,
      message: draft.message.trim(),
    };
    await saveInput(input);
  };

  const inp = "h-8 min-w-0 w-full max-w-full rounded border border-slate-300 bg-white px-2 text-[13px] text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-400 disabled:opacity-60";
  return (
    <>
      <Sheet open={open} onOpenChange={requestClose}>
        <SheetContent
          side="right"
          className="min-w-0 w-full sm:max-w-[820px] overflow-y-auto bg-white p-0"
          style={{ width: "min(820px, 100vw)", maxWidth: "100vw" }}
          onInteractOutside={(e) => { if (saving) e.preventDefault(); }}
          onEscapeKeyDown={(e) => { if (saving) e.preventDefault(); }}
          data-testid="sheet-add-enquiry"
        >
          <div className="border-b-4 border-slate-100 px-5 py-3">
            <SheetTitle className="text-base font-normal text-slate-900">Add Enquiry</SheetTitle>
            <SheetDescription className="sr-only">Record a new enquiry for one of your branches.</SheetDescription>
          </div>
          <div className="border-b-4 border-slate-100 px-2">
            <span className="inline-block border-b-2 border-orange-500 px-2 py-2 text-[12px] font-semibold text-orange-600">Personal Information</span>
          </div>

          {optsLoading && !opts ? (
            <div className="space-y-3 p-6" data-testid="status-options-loading">
              {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-7 animate-pulse rounded bg-slate-100" />)}
            </div>
          ) : optsErr ? (
            <div className="m-5 flex items-center gap-3 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700" data-testid="status-options-error">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span className="flex-1">Could not load branches and staff: {optsErr}</span>
              <button type="button" onClick={loadOpts} data-testid="button-retry-options" className="inline-flex h-8 items-center gap-1 rounded bg-[#ff6933] px-3 text-sm font-semibold text-white hover:bg-[#e85a28]">
                <RotateCcw className="h-3.5 w-3.5" /> Retry
              </button>
            </div>
          ) : opts && branches.length === 0 ? (
            <div className="m-5 rounded border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600" data-testid="status-no-branches">
              No branches are available to your account, so enquiries cannot be added here.
            </div>
          ) : (
            <form onSubmit={submit} noValidate className="min-w-0 px-5 py-5">
              <fieldset disabled={saving} className="grid min-w-0 grid-cols-1 gap-8 md:grid-cols-2">
                <div className="space-y-6">
                  <section className="space-y-2.5">
                    <H>Personal Details</H>
                    {multi && (
                      <Row label="Branch" req id="gymId" err={errs.gymId}>
                        <select id="gymId" data-testid="select-branch" value={d.gymId} onChange={(e) => set("gymId", e.target.value)} className={inp}>
                          <option value="">Select</option>
                          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                        </select>
                      </Row>
                    )}
                    <Row label="Full name" req id="name" err={errs.name}>
                      <input id="name" data-testid="input-name" maxLength={120} placeholder="First Name and Last Name" value={d.name} onChange={(e) => set("name", e.target.value)} className={inp} />
                    </Row>
                    <Row label="Country Code" id="countryCode" err={errs.countryCode}>
                      <select id="countryCode" data-testid="select-country-code" value={d.countryCode} onChange={(e) => set("countryCode", e.target.value)} className={inp}>
                        {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
                      </select>
                    </Row>
                    <Row label="Contact Number" req id="phone" err={errs.phone}>
                      <input id="phone" data-testid="input-phone" inputMode="numeric" maxLength={15} value={d.phone} onChange={(e) => set("phone", e.target.value.replace(/\D/g, ""))} className={inp} />
                    </Row>
                    <Row label="Email" id="email" err={errs.email}>
                      <input id="email" type="email" data-testid="input-email" maxLength={254} value={d.email} onChange={(e) => set("email", e.target.value)} className={inp} />
                    </Row>
                    <Row label="Gender" req id="gender" err={errs.gender}>
                      <div className="flex h-8 items-center gap-4 text-[13px]" role="radiogroup" id="gender">
                        {(["male", "female"] as const).map((g) => (
                          <label key={g} className="flex items-center gap-1.5 capitalize">
                            <input type="radio" name="gender" data-testid={`radio-gender-${g}`} checked={d.gender === g} onChange={() => set("gender", g)} className="accent-orange-600" />{g}
                          </label>
                        ))}
                      </div>
                    </Row>
                    <Row label="Locality" id="locality" err={errs.locality}>
                      <input id="locality" data-testid="input-locality" maxLength={200} placeholder="Enter a Locality" value={d.locality} onChange={(e) => set("locality", e.target.value)} className={inp} />
                    </Row>
                  </section>
                  <section>
                    <H>Schedule a trial / meeting</H>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[13px]">
                      {TRIALS.map((t) => (
                        <label key={t.v} className="flex items-center gap-1">
                          <input type="radio" name="trial" data-testid={`radio-trial-${t.v}`} checked={d.trialType === t.v} onChange={() => set("trialType", t.v)} className="accent-orange-600" />{t.l}
                        </label>
                      ))}
                    </div>
                    <p className="mt-2 text-[11px] text-slate-500">Saved as a trial request only. No class or trainer slot is reserved.</p>
                  </section>
                </div>

                <div className="space-y-6">
                  <section className="space-y-2.5">
                    <H>Lead Information</H>
                    <Row label="Enquiry Date" req id="enquiryDate" err={errs.enquiryDate}>
                      <input
                        id="enquiryDate"
                        type="date"
                        data-testid="input-enquiry-date"
                        value={todayOnlyEnquiryDate ? todayIst() : d.enquiryDate}
                        min={todayOnlyEnquiryDate ? todayIst() : undefined}
                        max={todayOnlyEnquiryDate ? todayIst() : undefined}
                        disabled={todayOnlyEnquiryDate}
                        onChange={(e) => set("enquiryDate", e.target.value)}
                        className={inp}
                      />
                    </Row>
                    <Row label="Service Name" req id="serviceName" err={errs.serviceName}>
                      <select id="serviceName" data-testid="select-service" value={d.serviceName} onChange={(e) => set("serviceName", e.target.value)} className={inp}>
                        <option value="">Select</option>
                        {SERVICES.map((s) => <option key={s}>{s}</option>)}
                      </select>
                    </Row>
                    <Row label="Lead source" req id="source" err={errs.source}>
                      <select id="source" data-testid="select-source" value={d.source} onChange={(e) => set("source", e.target.value)} className={inp}>
                        <option value="">Select</option>
                        {SOURCES.map((s) => <option key={s}>{s}</option>)}
                      </select>
                    </Row>
                    <Row label="Enquiry Type" req id="enquiryType" err={errs.enquiryType}>
                      <select id="enquiryType" data-testid="select-enquiry-type" value={d.enquiryType} onChange={(e) => set("enquiryType", e.target.value)} className={inp}>
                        <option value="">Select</option>
                        {TYPES.map((s) => <option key={s}>{s}</option>)}
                      </select>
                    </Row>
                  </section>
                  <section className="space-y-2.5">
                    <H>Schedule enquiry follow-up</H>
                    <Row label={lockedAssigneeValue ? "Sales Rep" : "Staff Name"} id="assignee" err={errs.assignee}>
                      {lockedAssigneeValue ? (
                        <input
                          id="assignee"
                          data-testid="text-locked-assignee"
                          value={lockedAssigneeName ?? ""}
                          readOnly
                          className={`${inp} cursor-default`}
                        />
                      ) : (
                        <select id="assignee" data-testid="select-staff" value={d.assignee} onChange={(e) => set("assignee", e.target.value)} className={inp}>
                          <option value="">Select</option>
                          {(opts?.staff ?? []).map((s) => <option key={s.value} value={s.value}>{s.name}</option>)}
                        </select>
                      )}
                    </Row>
                    <Row label="Date & Time (IST)" id="followUp" err={errs.followUp}>
                      <input id="followUp" type="datetime-local" data-testid="input-followup" value={d.followUp} onChange={(e) => set("followUp", e.target.value)} className={inp} />
                    </Row>
                    <Row label="Call Tag" id="callTag">
                      <div className="flex h-8 items-center gap-2 text-[13px]">
                        {TAGS.map((t) => (
                          <label key={t.v} className="flex items-center gap-1">
                            <input type="radio" name="callTag" data-testid={`radio-calltag-${t.v}`} checked={d.callTag === t.v} onChange={() => set("callTag", t.v)} className="accent-orange-600" />
                            <span className={`border px-1 ${t.c}`}>{t.l}</span>
                          </label>
                        ))}
                        {d.callTag && <button type="button" onClick={() => set("callTag", "")} className="text-[11px] text-slate-500 underline" data-testid="button-clear-calltag">Clear</button>}
                      </div>
                    </Row>
                    <Row label="Message" id="message" err={errs.message}>
                      <textarea id="message" data-testid="input-message" maxLength={250} rows={3} placeholder="Maximum 250 characters" value={d.message} onChange={(e) => set("message", e.target.value)} className={`${inp} h-auto py-1.5`} />
                      <div className="text-right text-[10px] text-slate-400">{d.message.length}/250</div>
                    </Row>
                    <p className="text-[11px] text-slate-500">The follow-up is saved on the enquiry record; no automatic reminder is sent.</p>
                  </section>
                </div>
              </fieldset>
              {saveErr && (
                <div className="mx-auto mt-4 flex max-w-md items-center gap-2 rounded border border-red-200 bg-red-50 p-2 text-[13px] text-red-700" data-testid="status-save-error">
                  <AlertTriangle className="h-4 w-4 shrink-0" />{saveErr} Press Save to retry.
                </div>
              )}
              <div className="mt-5 flex justify-center">
                <button type="submit" disabled={saving} data-testid="button-save-enquiry" className="inline-flex h-9 min-w-[110px] items-center justify-center gap-2 rounded bg-[#ff6933] px-6 text-sm font-semibold text-white hover:bg-[#e85a28] disabled:opacity-60">
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}{saving ? "Saving" : "Save"}
                </button>
              </div>
            </form>
          )}
        </SheetContent>
      </Sheet>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard this enquiry?</AlertDialogTitle>
            <AlertDialogDescription>The details you entered have not been saved.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-keep-editing">Keep editing</AlertDialogCancel>
            <AlertDialogAction data-testid="button-discard" className="bg-[#ff6933] hover:bg-[#e85a28]" onClick={() => { setDirty(false); onOpenChange(false); }}>Discard</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={duplicateMatches.length > 0}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setDuplicateMatches([]);
            setPendingDuplicateInput(null);
          }
        }}
      >
        <AlertDialogContent className="max-h-[85vh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>Possible duplicate enquiry</AlertDialogTitle>
            <AlertDialogDescription>
              We found existing enquiries in your accessible branches with the same phone number or email. Review one before deciding whether to create a separate record.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="max-h-64 space-y-2 overflow-y-auto">
            {duplicateMatches.map((lead) => (
              <div key={lead.id} className="rounded border border-slate-200 p-3 text-sm" data-testid={`duplicate-enquiry-${lead.id}`}>
                <div className="font-semibold text-slate-900">{lead.name} · #{lead.id}</div>
                <div className="text-slate-600">{lead.phone}{lead.email ? ` · ${lead.email}` : ""}</div>
                <div className="text-xs text-slate-500">{lead.gymName} · {lead.status}</div>
                <button
                  type="button"
                  data-testid={`button-open-duplicate-${lead.id}`}
                  className="mt-1 text-xs font-semibold text-orange-700 underline"
                  onClick={() => {
                    setDuplicateMatches([]);
                    setPendingDuplicateInput(null);
                    setDirty(false);
                    onOpenExisting(lead.id);
                  }}
                >
                  Open this enquiry
                </button>
              </div>
            ))}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-review-duplicate">Return to form</AlertDialogCancel>
            <AlertDialogAction
              data-testid="button-create-separate-enquiry"
              className="bg-[#ff6933] hover:bg-[#e85a28]"
              disabled={!pendingDuplicateInput || saving}
              onClick={(event) => {
                event.preventDefault();
                const input = pendingDuplicateInput;
                setDuplicateMatches([]);
                if (input) void saveInput(input, true);
              }}
            >
              Create separate record
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
