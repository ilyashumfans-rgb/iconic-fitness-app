import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Image, Linking, RefreshControl, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { AddMemberModal } from "@/components/staff-crm/AddMemberModal";
import {
  ChipRow,
  CrmScreen,
  crmStyles,
  EmptyState,
  ErrorText,
  notify,
  Pager,
  PrimaryButton,
  SearchBox,
  SelectField,
  StatTile,
  StatusPill,
} from "@/components/staff-crm/ui";
import { S } from "@/components/staff-dashboard/shared";
import { resolveImageUrl } from "@/lib/images";
import {
  fetchStaffMe,
  fmtDateTime,
  fmtDay,
  istDay,
  membersApi,
  PAYMENT_MODES,
  shiftDay,
  type LocalMember,
  type MemberBill,
  type StaffEnrollment,
  type StaffMe,
} from "@/lib/staffCrm";

type Tab = "members" | "pt";
type Sub = "bills" | "directory";
type Period = "today" | "yesterday" | "7d" | "month" | "lastMonth" | "all";
type View_ = "paid" | "pending" | "members_pending";
const PAGE = 25;
const money = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

function rangeFor(p: Period): { from: string; to: string } {
  const t = istDay();
  if (p === "today") return { from: t, to: t };
  if (p === "yesterday") return { from: shiftDay(t, -1), to: shiftDay(t, -1) };
  if (p === "7d") return { from: shiftDay(t, -6), to: t };
  if (p === "month") return { from: `${t.slice(0, 8)}01`, to: t };
  if (p === "lastMonth") {
    const firstThis = `${t.slice(0, 8)}01`;
    const lastPrev = shiftDay(firstThis, -1);
    return { from: `${lastPrev.slice(0, 8)}01`, to: lastPrev };
  }
  return { from: "", to: "" };
}

export default function StaffMembersScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ add?: string; mobile?: string; name?: string; email?: string }>();
  const [me, setMe] = useState<StaffMe | null>(null);
  const perms = useMemo(() => new Set(me?.permissions ?? []), [me]);
  const canBill = perms.has("crm.billing");
  const canRenewals = perms.has("client_renewals.manage");
  const canPt = me?.staffCategory === "sales_experts" && canBill;

  const [tab, setTab] = useState<Tab>("members");
  const [sub, setSub] = useState<Sub>("bills");
  const [period, setPeriod] = useState<Period>("month");
  const [view, setView] = useState<View_>("paid");
  const [payMode, setPayMode] = useState("all");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);

  const [bills, setBills] = useState<MemberBill[]>([]);
  const [directory, setDirectory] = useState<LocalMember[]>([]);
  const [enrollments, setEnrollments] = useState<StaffEnrollment[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [prefill, setPrefill] = useState<{ mobile?: string; name?: string; email?: string } | null>(null);

  useEffect(() => {
    void fetchStaffMe()
      .then(setMe)
      .catch(() => setMe(null));
  }, []);

  useEffect(() => {
    if (params.add === "1" && me) {
      setPrefill({ mobile: params.mobile, name: params.name, email: params.email });
      setAddOpen(true);
      router.setParams({ add: undefined });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.add, me]);

  const load = useCallback(async () => {
    setErr(null);
    const r = rangeFor(period);
    const [b, d, e] = await Promise.allSettled([membersApi.bills(r), membersApi.directory(), membersApi.enrollments()]);
    if (b.status === "fulfilled") setBills(b.value);
    else setErr(b.reason instanceof Error ? b.reason.message : "Could not load bills.");
    if (d.status === "fulfilled") setDirectory(d.value);
    if (e.status === "fulfilled") setEnrollments(e.value);
  }, [period]);
  useEffect(() => {
    setLoading(true);
    void load().finally(() => setLoading(false));
  }, [load]);
  useEffect(() => setPage(1), [tab, sub, period, view, payMode, q]);

  const ql = q.trim().toLowerCase();
  const billMatches = (b: MemberBill) =>
    (payMode === "all" || b.payModes.split(/,\s*/).includes(payMode)) &&
    (!ql || `${b.memberName} ${b.mobile} ${b.services} ${b.salesRep} ${b.id}`.toLowerCase().includes(ql));
  const scopedBills = bills.filter(billMatches);
  const paidBills = scopedBills.filter((b) => b.pendingInr <= 0 && b.paidInr > 0);
  const pendingBills = scopedBills.filter((b) => b.pendingInr > 0);
  const membersPending = useMemo(() => {
    const g = new Map<string, { mobile: string; name: string; pending: number; total: number; count: number }>();
    for (const b of pendingBills) {
      const cur = g.get(b.mobile) ?? { mobile: b.mobile, name: b.memberName, pending: 0, total: 0, count: 0 };
      cur.pending += b.pendingInr;
      cur.total += b.totalInr;
      cur.count += 1;
      g.set(b.mobile, cur);
    }
    return [...g.values()].sort((a, b) => b.pending - a.pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bills, payMode, ql]);

  const stats = {
    sales: scopedBills.reduce((s, b) => s + b.totalInr, 0),
    collected: scopedBills.reduce((s, b) => s + b.paidInr, 0),
    pending: scopedBills.reduce((s, b) => s + b.pendingInr, 0),
    count: scopedBills.length,
  };

  const dirRows = directory.filter((m) => !ql || `${m.name} ${m.mobile} ${m.email}`.toLowerCase().includes(ql));
  const ptRows = enrollments.filter((e) => e.kind === "pt" && (!ql || `${e.memberName} ${e.mobile} ${e.packageName}`.toLowerCase().includes(ql)));

  type Row =
    | { t: "bill"; b: MemberBill }
    | { t: "mp"; m: (typeof membersPending)[number] }
    | { t: "dir"; m: LocalMember }
    | { t: "pt"; e: StaffEnrollment };
  const all: Row[] =
    tab === "pt"
      ? ptRows.map((e) => ({ t: "pt", e }))
      : sub === "directory"
        ? dirRows.map((m) => ({ t: "dir", m }))
        : view === "members_pending"
          ? membersPending.map((m) => ({ t: "mp", m }))
          : (view === "paid" ? paidBills : pendingBills).map((b) => ({ t: "bill", b }));
  const totalPages = Math.max(1, Math.ceil(all.length / PAGE));
  const cur = Math.min(page, totalPages);
  const rows = all.slice((cur - 1) * PAGE, cur * PAGE);

  const deliver = async (b: MemberBill, ch: "email" | "whatsapp") => {
    setSending(`${b.id}:${ch}`);
    try {
      const r = await membersApi.deliverInvoice(b.id, ch);
      notify(r.status === "sent" ? "Invoice sent" : "Not sent", r.error ?? `Invoice ${ch === "email" ? "email" : "WhatsApp"}: ${r.status}`);
      setBills((cur) => cur.map((x) => (x.id === b.id ? { ...x, [ch === "email" ? "emailStatus" : "whatsappStatus"]: r.status } : x)));
    } catch (e) {
      notify("Could not send", e instanceof Error ? e.message : "Please try again.");
    } finally {
      setSending(null);
    }
  };

  const header = (
    <View style={crmStyles.filters}>
      <ChipRow
        value={tab}
        onChange={(v) => {
          if (v === "renewals") return router.push("/staff-renewals");
          setTab(v as Tab);
        }}
        options={[
          { value: "members", label: "Gym Members" },
          ...(canRenewals ? [{ value: "renewals", label: "Client Renewals" }] : []),
          ...(canPt ? [{ value: "pt", label: "PT Bookings" }] : []),
        ]}
      />
      {tab === "members" ? (
        <>
          <View style={crmStyles.statsRow}>
            <StatTile label="Bills" value={stats.count} />
            <StatTile label="Sales" value={money(stats.sales)} />
            <StatTile label="Collected" value={money(stats.collected)} tone="green" />
            <StatTile label="Pending" value={money(stats.pending)} tone="amber" />
          </View>
          <ChipRow
            value={sub}
            onChange={(v) => setSub(v as Sub)}
            options={[
              { value: "bills", label: "Bills" },
              { value: "directory", label: `Members · ${directory.length}` },
            ]}
          />
        </>
      ) : null}
      <SearchBox value={q} onChange={setQ} placeholder={tab === "pt" ? "Search name, mobile, package" : sub === "bills" ? "Search member, mobile, plan, bill #" : "Search name, mobile, email"} />
      {tab === "members" && sub === "bills" ? (
        <>
          <ChipRow<Period>
            value={period}
            onChange={setPeriod}
            testIDPrefix="period"
            options={[
              { value: "today", label: "Today" },
              { value: "yesterday", label: "Yesterday" },
              { value: "7d", label: "Last 7 days" },
              { value: "month", label: "This month" },
              { value: "lastMonth", label: "Last month" },
              { value: "all", label: "All" },
            ]}
          />
          <ChipRow<View_>
            value={view}
            onChange={setView}
            options={[
              { value: "paid", label: "Paid", count: paidBills.length },
              { value: "pending", label: "Pending", count: pendingBills.length },
              { value: "members_pending", label: "Members pending", count: membersPending.length },
            ]}
          />
          <View style={crmStyles.padX}>
            <SelectField
              label=""
              value={payMode}
              onChange={setPayMode}
              options={[{ value: "all", label: "All pay modes" }, ...PAYMENT_MODES.map((m) => ({ value: m, label: m }))]}
            />
          </View>
        </>
      ) : null}
      {err ? (
        <View style={crmStyles.padX}>
          <ErrorText>{err}</ErrorText>
        </View>
      ) : null}
    </View>
  );

  const renderRow = ({ item }: { item: Row }) => {
    if (item.t === "bill") {
      const b = item.b;
      return (
        <View style={crmStyles.rowCard} testID={`bill-${b.id}`}>
          <View style={crmStyles.rowTop}>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText weight="700" size={15} color={S.text}>
                {b.memberName}
              </AppText>
              <AppText size={12} color={S.muted}>
                Bill #{b.id} · {b.mobile} · {fmtDay(b.invoiceDate)}
              </AppText>
            </View>
            <StatusPill label={b.pendingInr > 0 ? `Due ${money(b.pendingInr)}` : "Paid"} color={b.pendingInr > 0 ? "#D97706" : "#16A34A"} />
          </View>
          <AppText size={13} color={S.text} numberOfLines={2}>
            {b.services}
          </AppText>
          <AppText size={12} color={S.muted}>
            Total {money(b.totalInr)} · Paid {money(b.paidInr)}
            {b.payModes ? ` · ${b.payModes}` : ""} · {b.salesRep}
          </AppText>
          <View style={crmStyles.rowActions}>
            <PrimaryButton small tone="light" icon="phone" label="Call" onPress={() => void Linking.openURL(`tel:${b.mobile}`)} />
            <PrimaryButton small tone="light" icon="mail" label={`Email${b.emailStatus === "sent" ? " ✓" : ""}`} busy={sending === `${b.id}:email`} onPress={() => void deliver(b, "email")} />
            <PrimaryButton small tone="light" icon="message-circle" label={`WhatsApp${b.whatsappStatus === "sent" ? " ✓" : ""}`} busy={sending === `${b.id}:whatsapp`} onPress={() => void deliver(b, "whatsapp")} />
          </View>
        </View>
      );
    }
    if (item.t === "mp") {
      const m = item.m;
      return (
        <View style={crmStyles.rowCard}>
          <View style={crmStyles.rowTop}>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText weight="700" size={15} color={S.text}>
                {m.name}
              </AppText>
              <AppText size={12} color={S.muted}>
                {m.mobile} · {m.count} bill{m.count === 1 ? "" : "s"} · Total {money(m.total)}
              </AppText>
            </View>
            <StatusPill label={`Due ${money(m.pending)}`} color="#D97706" />
          </View>
          <View style={crmStyles.rowActions}>
            <PrimaryButton small tone="light" icon="phone" label="Call" onPress={() => void Linking.openURL(`tel:${m.mobile}`)} />
          </View>
        </View>
      );
    }
    if (item.t === "dir") {
      const m = item.m;
      const img = m.photoUrl ? resolveImageUrl(m.photoUrl) : null;
      return (
        <View style={[crmStyles.rowCard, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
          <View style={styles.avatar}>
            {img ? (
              <Image source={{ uri: img }} style={styles.avatar} />
            ) : (
              <AppText weight="700" size={16} color={S.muted}>
                {(m.name || "?").slice(0, 1).toUpperCase()}
              </AppText>
            )}
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText weight="700" size={15} color={S.text}>
              {m.name}
            </AppText>
            <AppText size={12} color={S.muted}>
              {m.mobile} · {m.email || "No email"}
            </AppText>
            <AppText size={11} color={S.muted}>
              Last activity {fmtDateTime(m.lastActivityAt)}
            </AppText>
          </View>
          <PrimaryButton small tone="light" icon="phone" label="" onPress={() => void Linking.openURL(`tel:${m.mobile}`)} />
        </View>
      );
    }
    const e = item.e;
    return (
      <View style={crmStyles.rowCard}>
        <View style={crmStyles.rowTop}>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText weight="700" size={15} color={S.text}>
              {e.memberName}
            </AppText>
            <AppText size={12} color={S.muted}>
              {e.mobile} · {e.gymName}
            </AppText>
          </View>
          <StatusPill label={e.paymentStatus} color={e.paymentStatus === "paid" ? "#16A34A" : e.paymentStatus === "failed" ? "#DC2626" : "#D97706"} />
        </View>
        <AppText size={13} color={S.text}>
          {e.packageName} · {money(e.amountInr)}
        </AppText>
        <AppText size={12} color={S.muted}>
          Starts {fmtDay(e.startDate)} · Created {fmtDateTime(e.createdAt)}
        </AppText>
      </View>
    );
  };

  const keyOf = (r: Row) => (r.t === "bill" ? `b${r.b.id}` : r.t === "mp" ? `m${r.m.mobile}` : r.t === "dir" ? `d${r.m.gymId}:${r.m.mobile}` : `p${r.e.id}`);

  return (
    <CrmScreen
      title="Members"
      subtitle={me?.gymName?.trim() || "Branch members"}
      right={
        canBill ? (
          <PrimaryButton
            small
            icon="user-plus"
            label="Add"
            onPress={() => {
              setPrefill(null);
              setAddOpen(true);
            }}
            testID="button-add-membership"
          />
        ) : undefined
      }
    >
      {loading && !bills.length && !directory.length ? (
        <View style={{ paddingTop: 60 }}>
          <ActivityIndicator color={S.green} />
        </View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={keyOf}
          renderItem={renderRow}
          ListHeaderComponent={header}
          ListHeaderComponentStyle={{ marginHorizontal: -14 }}
          ListEmptyComponent={
            loading ? <ActivityIndicator color={S.green} /> : <EmptyState icon="users" title="Nothing to show" body="Try another period, view or search." />
          }
          ListFooterComponent={<Pager page={cur} totalPages={totalPages} onPage={setPage} />}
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

      <AddMemberModal
        visible={addOpen}
        me={me}
        prefill={prefill}
        onClose={() => setAddOpen(false)}
        onSaved={(r) => {
          setAddOpen(false);
          setTab("members");
          setSub("bills");
          setPeriod("today");
          setView(r.pendingInr > 0 ? "pending" : "paid");
          void load();
          notify(
            "Member added",
            `Bill #${r.id} saved · Total ${money(r.totalInr)} · Paid ${money(r.paidInr)}${r.pendingInr > 0 ? ` · Pending ${money(r.pendingInr)}` : ""}${r.customerNotesStatus === "pending" ? "\nCustomer notes are waiting for approval." : ""}`,
          );
        }}
      />
    </CrmScreen>
  );
}

const styles = StyleSheet.create({
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: S.bg, alignItems: "center", justifyContent: "center", overflow: "hidden" },
});
