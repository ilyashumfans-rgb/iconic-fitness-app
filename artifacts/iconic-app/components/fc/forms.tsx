import { useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { ErrorText, Field, FormModal, PrimaryButton, SectionTitle, SelectField } from "@/components/staff-crm/ui";
import { formatInr, S } from "@/components/staff-dashboard/shared";
import { fcFetch, fcSend } from "@/lib/fcSession";

import {
  isoToIstInputs,
  istToIso,
  KINDS,
  parseAmount,
  roi,
  SOURCES,
  STAGES,
  statusesFor,
  validDateKey,
  type Activity,
  type Lead,
} from "./shared";

const numStr = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));

// ───────────────────────── Lead form ─────────────────────────

export function LeadForm({
  visible,
  lead,
  onClose,
  onSaved,
}: {
  visible: boolean;
  lead: Lead | null;
  onClose: () => void;
  onSaved: (lead: Lead) => void;
}) {
  const empty = {
    name: "",
    company: "",
    mobile: "",
    email: "",
    city: "",
    proposedLocation: "",
    investmentBudget: "",
    dealValue: "",
    source: "referral",
    stage: "new",
    nextFollowUp: "",
    notes: "",
    lostReason: "",
  };
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setErr(null);
    setF(
      lead
        ? {
            name: lead.name,
            company: lead.company,
            mobile: lead.mobile,
            email: lead.email,
            city: lead.city,
            proposedLocation: lead.proposedLocation,
            investmentBudget: numStr(lead.investmentBudget),
            dealValue: numStr(lead.dealValue),
            source: lead.source,
            stage: lead.stage,
            nextFollowUp: lead.nextFollowUp ?? "",
            notes: lead.notes,
            lostReason: lead.lostReason,
          }
        : empty,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, lead]);

  const set = (k: keyof typeof empty) => (v: string) => setF((p) => ({ ...p, [k]: v }));

  const save = async () => {
    setErr(null);
    if (f.name.trim().length < 2) return setErr("Enter the prospect's name.");
    const digits = f.mobile.replace(/\D/g, "");
    if (f.mobile.trim() && (digits.length < 10 || digits.length > 13)) return setErr("Enter a valid mobile number.");
    const budget = parseAmount(f.investmentBudget);
    const deal = parseAmount(f.dealValue);
    if (Number.isNaN(budget) || Number.isNaN(deal)) return setErr("Amounts must be numbers (in ₹).");
    if (f.nextFollowUp.trim() && !validDateKey(f.nextFollowUp.trim())) return setErr("Follow-up date must be YYYY-MM-DD.");
    setBusy(true);
    try {
      const body = {
        name: f.name.trim(),
        company: f.company.trim(),
        mobile: f.mobile.trim(),
        email: f.email.trim(),
        city: f.city.trim(),
        proposedLocation: f.proposedLocation.trim(),
        investmentBudget: budget,
        dealValue: deal,
        source: f.source,
        stage: f.stage,
        nextFollowUp: f.nextFollowUp.trim() || null,
        notes: f.notes.trim(),
        lostReason: f.stage === "lost" ? f.lostReason.trim() : "",
      };
      const saved = lead ? await fcSend<Lead>(`/fc/leads/${lead.id}`, "PATCH", body) : await fcSend<Lead>("/fc/leads", "POST", body);
      onSaved(saved);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal
      visible={visible}
      title={lead ? "Edit lead" : "Add franchise lead"}
      onClose={onClose}
      footer={<PrimaryButton label={lead ? "Save changes" : "Add lead"} icon="check" busy={busy} onPress={() => void save()} testID="fc-lead-save" />}
    >
      <SectionTitle>Prospect</SectionTitle>
      <Field label="Name" required value={f.name} onChange={set("name")} placeholder="Investor / contact name" testID="fc-lead-name" />
      <Field label="Company" value={f.company} onChange={set("company")} placeholder="e.g. FitLife Pvt. Ltd." testID="fc-lead-company" />
      <Field label="Mobile" value={f.mobile} onChange={set("mobile")} keyboardType="phone-pad" placeholder="10-digit mobile" testID="fc-lead-mobile" />
      <Field label="Email" value={f.email} onChange={set("email")} keyboardType="email-address" placeholder="name@example.com" testID="fc-lead-email" />
      <Field label="City" value={f.city} onChange={set("city")} placeholder="e.g. Bengaluru" />
      <SectionTitle>Franchise opportunity</SectionTitle>
      <Field label="Proposed location" value={f.proposedLocation} onChange={set("proposedLocation")} placeholder="e.g. Whitefield" testID="fc-lead-location" />
      <Field label="Investment budget (₹)" value={f.investmentBudget} onChange={set("investmentBudget")} keyboardType="numeric" placeholder="e.g. 5000000" />
      <Field label="Deal value (₹)" value={f.dealValue} onChange={set("dealValue")} keyboardType="numeric" placeholder="Franchise fee / contract value" />
      <SelectField label="Lead source" value={f.source} options={SOURCES.map((s) => ({ value: s.value, label: s.label }))} onChange={set("source")} />
      <SelectField label="Pipeline stage" value={f.stage} options={STAGES.map((s) => ({ value: s.value, label: s.label }))} onChange={set("stage")} testID="fc-lead-stage" />
      {f.stage === "lost" ? <Field label="Reason lost" value={f.lostReason} onChange={set("lostReason")} /> : null}
      <Field label="Next follow-up (YYYY-MM-DD)" value={f.nextFollowUp} onChange={set("nextFollowUp")} placeholder="2026-12-15" />
      <Field label="Notes" value={f.notes} onChange={set("notes")} multiline />
      <ErrorText>{err}</ErrorText>
    </FormModal>
  );
}

// ───────────────────────── Activity form ─────────────────────────

const DATA_FIELDS: Record<string, { key: string; label: string; numeric?: boolean; placeholder?: string }[]> = {
  meeting: [{ key: "location", label: "Meeting place / link" }],
  presentation: [{ key: "audience", label: "Presented to" }, { key: "deck", label: "Deck / model presented", placeholder: "e.g. Standard franchise model 2026" }],
  proposal: [
    { key: "franchiseFee", label: "Franchise fee (₹)", numeric: true },
    { key: "totalInvestment", label: "Total investment (₹)", numeric: true },
    { key: "royaltyPct", label: "Royalty (%)", numeric: true },
    { key: "validTill", label: "Offer valid till (YYYY-MM-DD)" },
  ],
  site_visit: [
    { key: "address", label: "Site address" },
    { key: "areaSqft", label: "Area (sq ft)", numeric: true },
    { key: "monthlyRent", label: "Monthly rent (₹)", numeric: true },
    { key: "rating", label: "Site rating (1–5)", numeric: true },
  ],
  message: [{ key: "channel", label: "Channel", placeholder: "WhatsApp / Email / SMS" }],
};

export function ActivityForm({
  visible,
  kind: fixedKind,
  leadId: fixedLeadId,
  activity,
  onClose,
  onSaved,
}: {
  visible: boolean;
  kind?: string;
  leadId?: number;
  activity?: Activity | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [kind, setKind] = useState(fixedKind ?? "meeting");
  const [leadId, setLeadId] = useState<string>(fixedLeadId ? String(fixedLeadId) : "");
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [status, setStatus] = useState("scheduled");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [data, setData] = useState<Record<string, string>>({});
  const [leads, setLeads] = useState<Lead[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setErr(null);
    if (activity) {
      setKind(activity.kind);
      setLeadId(String(activity.leadId));
      setTitle(activity.title);
      setDetail(activity.detail);
      setStatus(activity.status);
      const io = isoToIstInputs(activity.scheduledAt);
      setDate(io.date);
      setTime(io.time);
      setData(Object.fromEntries(Object.entries(activity.data ?? {}).map(([k, v]) => [k, v === null ? "" : String(v)])));
    } else {
      const k = fixedKind ?? "meeting";
      setKind(k);
      setLeadId(fixedLeadId ? String(fixedLeadId) : "");
      setTitle("");
      setDetail("");
      setStatus(statusesFor(k)[0]?.value ?? "scheduled");
      setDate("");
      setTime("");
      setData({});
    }
    if (!fixedLeadId && !activity) {
      void fcFetch("/fc/leads")
        .then((r) => (r.ok ? r.json() : { rows: [] }))
        .then((b: { rows: Lead[] }) => setLeads(b.rows ?? []))
        .catch(() => setLeads([]));
    }
  }, [visible, activity, fixedKind, fixedLeadId]);

  const statusOptions = statusesFor(kind).map((s) => ({ value: s.value, label: s.label }));
  useEffect(() => {
    if (!statusOptions.some((s) => s.value === status)) setStatus(statusOptions[0]?.value ?? "scheduled");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  const calc = useMemo(() => {
    if (kind !== "business_case") return null;
    const n = (k: string) => Number((data[k] ?? "").replace(/[,₹\s]/g, "")) || 0;
    return roi({ investment: n("investment"), monthlyRevenue: n("monthlyRevenue"), monthlyExpenses: n("monthlyExpenses"), royaltyPct: n("royaltyPct") });
  }, [kind, data]);

  const setD = (k: string) => (v: string) => setData((p) => ({ ...p, [k]: v }));

  const save = async () => {
    setErr(null);
    if (!leadId) return setErr("Pick the lead this is for.");
    if (title.trim().length < 2) return setErr("Enter a title.");
    let scheduledAt: string | null = null;
    if (date.trim()) {
      if (!validDateKey(date.trim())) return setErr("Date must be YYYY-MM-DD.");
      if (time.trim() && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(time.trim())) return setErr("Time must be HH:MM (24-hour).");
      scheduledAt = istToIso(date, time);
    }
    const fields = kind === "business_case"
      ? [
          { key: "investment", numeric: true },
          { key: "monthlyRevenue", numeric: true },
          { key: "monthlyExpenses", numeric: true },
          { key: "royaltyPct", numeric: true },
        ]
      : DATA_FIELDS[kind] ?? [];
    const payload: Record<string, string | number | null> = {};
    for (const fd of fields) {
      const raw = (data[fd.key] ?? "").trim();
      if (fd.numeric) {
        const v = parseAmount(raw);
        if (Number.isNaN(v)) return setErr("Number fields must contain numbers only.");
        payload[fd.key] = v;
      } else payload[fd.key] = raw;
    }
    if (calc) {
      payload.monthlyProfit = Math.round(calc.monthlyProfit);
      payload.paybackMonths = calc.paybackMonths === null ? null : Math.round(calc.paybackMonths * 10) / 10;
      payload.roiPct = calc.roiPct === null ? null : Math.round(calc.roiPct * 10) / 10;
    }
    setBusy(true);
    try {
      if (activity) {
        await fcSend(`/fc/activities/${activity.id}`, "PATCH", { title: title.trim(), detail: detail.trim(), status, scheduledAt, data: payload });
      } else {
        await fcSend("/fc/activities", "POST", { leadId: Number(leadId), kind, title: title.trim(), detail: detail.trim(), status, scheduledAt, data: payload });
      }
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  };

  const meta = KINDS[kind] ?? KINDS.note;
  return (
    <FormModal
      visible={visible}
      title={activity ? `Edit ${meta.label.toLowerCase()}` : `New ${meta.label.toLowerCase()}`}
      onClose={onClose}
      footer={<PrimaryButton label={activity ? "Save changes" : "Save"} icon="check" busy={busy} onPress={() => void save()} testID="fc-activity-save" />}
    >
      {!fixedKind && !activity ? (
        <SelectField
          label="Type"
          value={kind}
          options={Object.entries(KINDS).map(([value, k]) => ({ value, label: k.label }))}
          onChange={setKind}
          testID="fc-activity-kind"
        />
      ) : null}
      {!fixedLeadId && !activity ? (
        <SelectField
          label="Lead"
          required
          value={leadId}
          placeholder={leads.length ? "Select lead" : "Add a lead first"}
          options={leads.map((l) => ({ value: String(l.id), label: l.company ? `${l.name} – ${l.company}` : l.name }))}
          onChange={setLeadId}
          testID="fc-activity-lead"
        />
      ) : null}
      <Field label="Title" required value={title} onChange={setTitle} placeholder={`e.g. ${meta.label} – ${kind === "site_visit" ? "Whitefield" : "FitLife Pvt. Ltd."}`} testID="fc-activity-title" />
      <SelectField label="Status" value={status} options={statusOptions} onChange={setStatus} testID="fc-activity-status" />
      <View style={styles.row}>
        <View style={{ flex: 1.4 }}>
          <Field label="Date (YYYY-MM-DD)" value={date} onChange={setDate} placeholder="2026-12-12" testID="fc-activity-date" />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Time (HH:MM)" value={time} onChange={setTime} placeholder="10:30" testID="fc-activity-time" />
        </View>
      </View>
      {kind === "business_case" ? (
        <>
          <SectionTitle>ROI calculator</SectionTitle>
          <Field label="Total investment (₹)" value={data.investment ?? ""} onChange={setD("investment")} keyboardType="numeric" testID="fc-roi-investment" />
          <Field label="Expected monthly revenue (₹)" value={data.monthlyRevenue ?? ""} onChange={setD("monthlyRevenue")} keyboardType="numeric" testID="fc-roi-revenue" />
          <Field label="Monthly operating expenses (₹)" value={data.monthlyExpenses ?? ""} onChange={setD("monthlyExpenses")} keyboardType="numeric" testID="fc-roi-expenses" />
          <Field label="Royalty (% of revenue)" value={data.royaltyPct ?? ""} onChange={setD("royaltyPct")} keyboardType="numeric" />
          {calc ? (
            <View style={styles.calc} testID="fc-roi-result">
              <CalcRow label="Monthly royalty" value={formatInr(calc.royalty)} />
              <CalcRow label="Monthly profit" value={formatInr(calc.monthlyProfit)} strong />
              <CalcRow label="Annual profit" value={formatInr(calc.annualProfit)} />
              <CalcRow label="Payback period" value={calc.paybackMonths === null ? "—" : `${calc.paybackMonths.toFixed(1)} months`} strong />
              <CalcRow label="Annual ROI" value={calc.roiPct === null ? "—" : `${calc.roiPct.toFixed(1)}%`} strong />
            </View>
          ) : null}
        </>
      ) : (DATA_FIELDS[kind] ?? []).length ? (
        <>
          <SectionTitle>Details</SectionTitle>
          {(DATA_FIELDS[kind] ?? []).map((fd) => (
            <Field
              key={fd.key}
              label={fd.label}
              value={data[fd.key] ?? ""}
              onChange={setD(fd.key)}
              keyboardType={fd.numeric ? "numeric" : undefined}
              placeholder={fd.placeholder}
            />
          ))}
        </>
      ) : null}
      <Field label={kind === "site_visit" ? "Assessment notes" : "Notes"} value={detail} onChange={setDetail} multiline testID="fc-activity-detail" />
      <ErrorText>{err}</ErrorText>
    </FormModal>
  );
}

function CalcRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.calcRow}>
      <AppText size={13} color={S.muted}>
        {label}
      </AppText>
      <AppText weight={strong ? "700" : "600"} size={strong ? 15 : 13} color={strong ? S.greenDeep : S.text}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 10 },
  calc: { backgroundColor: S.greenSoft, borderRadius: 14, padding: 14, gap: 8, borderWidth: 1, borderColor: "#FED7AA" },
  calcRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
});
