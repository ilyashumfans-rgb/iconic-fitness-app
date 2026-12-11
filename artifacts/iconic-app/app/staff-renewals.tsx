import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Linking, RefreshControl, View } from "react-native";

import { AppText } from "@/components/AppText";
import {
  ChipRow,
  CrmScreen,
  crmStyles,
  EmptyState,
  ErrorText,
  Field,
  FormModal,
  notify,
  Pager,
  PrimaryButton,
  SearchBox,
  SelectField,
  StatTile,
  StatusPill,
} from "@/components/staff-crm/ui";
import { S } from "@/components/staff-dashboard/shared";
import {
  fmtDay,
  renewalsApi,
  type RenewalBucket,
  type RenewalOutcome,
  type RenewalRow,
  type RenewalsResponse,
} from "@/lib/staffCrm";

const BUCKETS: { value: RenewalBucket; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "expiring_today", label: "Due today" },
  { value: "expiring_1_7", label: "1–7 days" },
  { value: "expiring_8_15", label: "8–15 days" },
  { value: "expiring_16_30", label: "16–30 days" },
  { value: "expired", label: "Expired" },
  { value: "renewed", label: "Renewed" },
  { value: "missing_expiry", label: "Missing expiry" },
];
const OUTCOMES: { value: RenewalOutcome; label: string }[] = [
  { value: "called_interested", label: "Interested" },
  { value: "called_not_interested", label: "Not interested" },
  { value: "will_renew_later", label: "Will renew later" },
  { value: "payment_pending", label: "Payment pending" },
  { value: "follow_up_required", label: "Follow-up required" },
  { value: "no_response", label: "No response" },
  { value: "renewed", label: "Renewed" },
  { value: "not_renewing", label: "Not renewing" },
];
const OUTCOME_LABEL = Object.fromEntries(OUTCOMES.map((o) => [o.value, o.label])) as Record<string, string>;
const money = (n: number | null | undefined) => (n == null ? "—" : `₹${Math.round(n).toLocaleString("en-IN")}`);

function statusTone(r: RenewalRow): { label: string; color: string } {
  const s = r.renewalStatus;
  if (s === "renewed") return { label: "Renewed", color: "#16A34A" };
  if (s === "expired") return { label: "Expired", color: "#DC2626" };
  if (s === "missing_expiry") return { label: "No expiry", color: "#6B7280" };
  if (r.daysRemaining != null && r.daysRemaining <= 7) return { label: r.daysRemaining === 0 ? "Due today" : `${r.daysRemaining}d left`, color: "#D97706" };
  if (r.daysRemaining != null && r.daysRemaining <= 30) return { label: `${r.daysRemaining}d left`, color: "#2563EB" };
  return { label: "Active", color: "#16A34A" };
}

export default function StaffRenewalsScreen() {
  const [data, setData] = useState<RenewalsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [status, setStatus] = useState<RenewalBucket>("all");
  const [view, setView] = useState<"current" | "history">("current");
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const [target, setTarget] = useState<RenewalRow | null>(null);
  const [outcome, setOutcome] = useState<RenewalOutcome>("follow_up_required");
  const [note, setNote] = useState("");
  const [next, setNext] = useState("");
  const [formErr, setFormErr] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setSearch(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => setPage(1), [status, view, search]);

  const load = useCallback(async () => {
    setErr(null);
    try {
      setData(await renewalsApi.list({ status, view, search, page }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load renewals.");
    }
  }, [status, view, search, page]);
  useEffect(() => {
    setLoading(true);
    void load().finally(() => setLoading(false));
  }, [load]);

  const s = data?.summary;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / (data.pageSize || 25))) : 1;

  const save = async () => {
    if (!target) return;
    if (next && !/^\d{4}-\d{2}-\d{2}$/.test(next)) return setFormErr("Next follow-up must be YYYY-MM-DD.");
    setSaving(true);
    setFormErr("");
    try {
      await renewalsApi.followup(target, { outcome, note: note.trim(), nextFollowupAt: next || null });
      setTarget(null);
      notify("Follow-up saved", target.name);
      void load();
    } catch (e) {
      setFormErr(e instanceof Error ? e.message : "Could not save the follow-up.");
    } finally {
      setSaving(false);
    }
  };

  const header = (
    <View style={crmStyles.filters}>
      <View style={crmStyles.statsRow}>
        <StatTile label="Clients" value={s?.totalClients ?? 0} />
        <StatTile label="Due 7d" value={s?.due7Days ?? 0} tone="amber" />
        <StatTile label="Expired" value={s?.expiredMemberships ?? 0} tone="red" />
        <StatTile label="Renewed" value={s?.renewedClients ?? 0} tone="green" />
      </View>
      <View style={crmStyles.statsRow}>
        <StatTile label="Due today" value={s?.dueToday ?? 0} tone="amber" />
        <StatTile label="Due 30d" value={s?.due30Days ?? 0} />
        <StatTile label="Overdue F/U" value={s?.overdueFollowups ?? 0} tone="red" />
        <StatTile label="Pending ₹" value={money(s?.pendingRenewalAmountInr ?? 0)} />
      </View>
      <SearchBox value={q} onChange={setQ} placeholder="Search name, mobile, email, plan" />
      <ChipRow
        value={view}
        onChange={(v) => setView(v as "current" | "history")}
        options={[
          { value: "current", label: "Current memberships" },
          { value: "history", label: "Renewal history" },
        ]}
      />
      <ChipRow value={status} onChange={setStatus} options={BUCKETS} testIDPrefix="renewal-status" />
      <View style={crmStyles.padX}>
        <AppText size={12} color={S.muted}>
          {data?.total ?? 0} client{data?.total === 1 ? "" : "s"}
        </AppText>
      </View>
      {err ? (
        <View style={crmStyles.padX}>
          <ErrorText>{err}</ErrorText>
        </View>
      ) : null}
    </View>
  );

  const renderRow = ({ item: r }: { item: RenewalRow }) => {
    const tone = statusTone(r);
    return (
      <View style={crmStyles.rowCard} testID={`renewal-${r.clientKey}`}>
        <View style={crmStyles.rowTop}>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText weight="700" size={15} color={S.text}>
              {r.name || "Member"}
            </AppText>
            <AppText size={12} color={S.muted}>
              {r.mobile || "No mobile"} · {r.gymName}
            </AppText>
          </View>
          <StatusPill label={tone.label} color={tone.color} />
        </View>
        <AppText size={13} color={S.text}>
          {r.membership.planName || r.membership.serviceName || "Membership"} · {money(r.membership.amountInr)}
        </AppText>
        <AppText size={12} color={S.muted}>
          {fmtDay(r.membership.startDate)} → {fmtDay(r.membership.expiryDate)}
          {r.assignedEmployee ? ` · ${r.assignedEmployee}` : ""}
        </AppText>
        <AppText size={12} color={r.overdueFollowup ? S.red : S.muted}>
          Follow-up: {r.overdueFollowup ? "Overdue" : r.nextFollowupAt ? fmtDay(r.nextFollowupAt) : "Not scheduled"}
          {r.lastFollowupOutcome ? ` · Last: ${OUTCOME_LABEL[r.lastFollowupOutcome] ?? r.lastFollowupOutcome}` : ""}
        </AppText>
        <View style={crmStyles.rowActions}>
          <PrimaryButton small tone="light" icon="phone" label="Call" disabled={!r.mobile} onPress={() => void Linking.openURL(`tel:${r.mobile}`)} />
          <PrimaryButton
            small
            tone="light"
            icon="message-circle"
            label="WhatsApp"
            disabled={!r.mobile}
            onPress={() => {
              const d = r.mobile.replace(/\D/g, "");
              void Linking.openURL(`https://wa.me/${d.length === 10 ? `91${d}` : d}`);
            }}
          />
          <PrimaryButton
            small
            icon="clock"
            label="Log follow-up"
            onPress={() => {
              setTarget(r);
              setOutcome("follow_up_required");
              setNote("");
              setNext("");
              setFormErr("");
            }}
            testID={`button-renewal-followup-${r.clientKey}`}
          />
        </View>
      </View>
    );
  };

  return (
    <CrmScreen title="Client renewals" subtitle="Renewal follow-ups">
      {loading && !data ? (
        <View style={{ paddingTop: 60 }}>
          <ActivityIndicator color={S.green} />
        </View>
      ) : (
        <FlatList
          data={data?.rows ?? []}
          keyExtractor={(r) => `${r.gymId}:${r.clientKey}:${r.membership.sourceBillId}`}
          renderItem={renderRow}
          ListHeaderComponent={header}
          ListHeaderComponentStyle={{ marginHorizontal: -14 }}
          ListEmptyComponent={loading ? <ActivityIndicator color={S.green} /> : <EmptyState icon="refresh-cw" title="No clients here" body="Try another status or search." />}
          ListFooterComponent={<Pager page={page} totalPages={totalPages} onPage={setPage} />}
          contentContainerStyle={crmStyles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await load();
                setRefreshing(false);
              }}
              tintColor={S.green}
            />
          }
          keyboardShouldPersistTaps="handled"
        />
      )}

      <FormModal
        visible={!!target}
        title={target ? `Follow-up · ${target.name}` : "Follow-up"}
        onClose={() => setTarget(null)}
        footer={
          <>
            <View style={crmStyles.col}>
              <PrimaryButton tone="light" label="Cancel" onPress={() => setTarget(null)} />
            </View>
            <View style={crmStyles.col}>
              <PrimaryButton label="Save" icon="check" busy={saving} onPress={() => void save()} testID="button-save-renewal-followup" />
            </View>
          </>
        }
      >
        <SelectField label="Outcome" required value={outcome} onChange={(v) => setOutcome(v as RenewalOutcome)} options={OUTCOMES} />
        <Field label="Note" value={note} onChange={setNote} multiline maxLength={1000} />
        <Field label="Next follow-up (YYYY-MM-DD)" value={next} onChange={setNext} maxLength={10} placeholder="Optional" />
        <ErrorText>{formErr}</ErrorText>
      </FormModal>
    </CrmScreen>
  );
}
