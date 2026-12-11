import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import {
  ChipRow,
  CrmScreen,
  crmStyles,
  EmptyState,
  ErrorText,
  Field,
  FormModal,
  PrimaryButton,
  SearchBox,
  SectionTitle,
  SelectField,
  StatTile,
} from "@/components/staff-crm/ui";
import type { HrHomeData } from "@/components/staff-dashboard/HrHome";
import { categoryShort, errorOf, shortDate } from "@/components/staff-dashboard/fm";
import { formatInr, istToday, S, useStaffJson, type FeatherName } from "@/components/staff-dashboard/shared";
import { istTime, StatusChip } from "@/components/staff-dashboard/studio";
import { staffFetch } from "@/lib/staffSession";

type Tab = "leave" | "payroll" | "attendance" | "employees" | "directory" | "reports" | "approvals" | "settings";
const TABS: { value: Tab; label: string }[] = [
  { value: "leave", label: "Leave" },
  { value: "payroll", label: "Payroll" },
  { value: "attendance", label: "Attendance" },
  { value: "employees", label: "Employees" },
  { value: "directory", label: "Directory" },
  { value: "reports", label: "Reports" },
  { value: "approvals", label: "Approvals" },
  { value: "settings", label: "Settings" },
];

type Leave = {
  id: number;
  staffId: number;
  staffName: string;
  staffCategory: string | null;
  gymName: string | null;
  leaveDate: string;
  reason: string;
  status: "pending" | "approved" | "rejected";
  reviewerNote: string | null;
  createdAt: string;
};
type Employee = {
  staffId: number;
  name: string;
  email: string;
  employeeCode: string | null;
  staffCategory: string | null;
  gymName: string | null;
  isActive: boolean;
  department: string;
  designation: string;
  employmentType: "full_time" | "part_time" | "contract" | "intern";
  dateOfBirth: string | null;
  address: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  joiningDate: string | null;
  probationEndDate: string | null;
  notes: string;
};
type HrRecord = {
  id: number;
  module: string;
  employeeId: number;
  employeeName: string;
  title: string;
  description: string;
  status: string;
  entryDate: string | null;
  amount: number | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};
type Punch = { id: number; staffId: number; staffName: string; occurredAt: string; direction: string; deviceCode: string };

const RECORD_STATUSES = [
  { value: "pending", label: "Pending" },
  { value: "in_progress", label: "In progress" },
  { value: "approved", label: "Approved" },
  { value: "completed", label: "Completed" },
  { value: "closed", label: "Closed" },
  { value: "rejected", label: "Rejected" },
];
const EMPLOYMENT = [
  { value: "full_time", label: "Full time" },
  { value: "part_time", label: "Part time" },
  { value: "contract", label: "Contract" },
  { value: "intern", label: "Intern" },
];
const PERMISSION_LABELS: Record<string, string> = {
  "hr.dashboard": "HR dashboard",
  "hr.corporate.scope": "Company-wide scope",
  "hr.employees.view": "View employees",
  "hr.employees.manage": "Edit employee profiles",
  "hr.attendance.view": "View attendance",
  "hr.leave.manage": "Review leave",
  "hr.payroll.view": "View payroll",
  "hr.payroll.manage": "Manage payroll",
  "hr.salary.view": "See salary amounts",
  "hr.salary.manage": "Manage salary amounts",
  "hr.self_service.view": "View employee requests",
  "hr.self_service.manage": "Handle employee requests",
  "hr.recruitment.view": "View recruitment",
  "hr.exit.view": "View exits",
};

const nice = (s: string) => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const ymd = (v: string | null) => (v ? v.slice(0, 10) : "");
const tone = (s: string): "green" | "orange" | "red" | "grey" | "blue" =>
  s === "approved" || s === "completed" ? "green" : s === "rejected" ? "red" : s === "closed" ? "grey" : s === "in_progress" ? "blue" : "orange";

/** HR Manager workspace: leave, payroll, attendance, employees, directory, reports, approvals and settings. */
export default function StaffHrScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const initial = TABS.some((t) => t.value === params.tab) ? (params.tab as Tab) : "leave";
  const [tab, setTab] = useState<Tab>(initial);
  const [date, setDate] = useState(istToday());
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const home = useStaffJson<HrHomeData>("/hrms/mobile-home");
  const leaves = useStaffJson<{ requests: Leave[] }>(tab === "leave" || tab === "approvals" || tab === "reports" ? "/hrms/leaves" : null);
  const employees = useStaffJson<Employee[]>(["employees", "directory", "reports", "payroll"].includes(tab) ? "/hrms/employees" : null);
  const payroll = useStaffJson<HrRecord[]>(tab === "payroll" ? "/hrms/records?module=payroll" : null);
  const selfReq = useStaffJson<HrRecord[]>(tab === "approvals" ? "/hrms/records?module=self_service" : null);
  const exits = useStaffJson<HrRecord[]>(tab === "reports" ? "/hrms/records?module=exit" : null);
  const punches = useStaffJson<Punch[]>(tab === "attendance" ? `/hrms/attendance?from=${date}&to=${date}` : null);

  const [leaveFilter, setLeaveFilter] = useState<"pending" | "approved" | "rejected">("pending");
  const [empFilter, setEmpFilter] = useState<"active" | "inactive" | "all">("active");
  const [rejecting, setRejecting] = useState<Leave | null>(null);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState<Employee | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [payForm, setPayForm] = useState<Record<string, string> | null>(null);
  const [recordEdit, setRecordEdit] = useState<HrRecord | null>(null);
  const [recordStatus, setRecordStatus] = useState("pending");
  const [modalError, setModalError] = useState("");

  const perms = home.data?.permissions ?? [];
  const can = (key: string) => perms.includes("admin") || perms.includes(key);
  const salary = home.data?.salaryAccess ?? false;

  const allLeaves = leaves.data?.requests ?? [];
  const empList = employees.data ?? [];
  const q = search.trim().toLowerCase();
  const filteredEmployees = empList.filter(
    (e) =>
      (empFilter === "all" || (empFilter === "active" ? e.isActive : !e.isActive)) &&
      (!q || [e.name, e.email, e.designation, e.department, e.employeeCode ?? "", e.gymName ?? ""].some((v) => v.toLowerCase().includes(q))),
  );

  const run = async (key: string, path: string, init: RequestInit, onDone: () => void, fallback: string) => {
    setBusy(key);
    setError("");
    setModalError("");
    try {
      const res = await staffFetch(path, init);
      if (!res.ok) {
        const msg = await errorOf(res, fallback);
        setError(msg);
        setModalError(msg);
        return false;
      }
      onDone();
      void home.reload();
      return true;
    } catch {
      setError("Network problem — please try again.");
      setModalError("Network problem — please try again.");
      return false;
    } finally {
      setBusy(null);
    }
  };

  const reviewLeave = (l: Leave, status: "approved" | "rejected", reviewerNote = "") =>
    run(`leave-${l.id}`, `/hrms/leaves/${l.id}`, { method: "PATCH", body: JSON.stringify({ status, reviewerNote }) }, () => void leaves.reload(), "Could not update this leave request.");

  const updateRecordStatus = (r: HrRecord, status: string, reload: () => Promise<void>) =>
    run(
      `rec-${r.id}`,
      `/hrms/records/${r.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({ title: r.title, description: r.description, status, entryDate: r.entryDate ? ymd(r.entryDate) : null, amount: r.amount, metadata: r.metadata ?? {} }),
      },
      () => void reload(),
      "Could not update this record.",
    );

  /* Attendance: group punches into first-in / last-out per person. */
  const attendanceRows = useMemo(() => {
    const map = new Map<number, { name: string; first: string | null; last: string | null; count: number }>();
    for (const p of punches.data ?? []) {
      const row = map.get(p.staffId) ?? { name: p.staffName, first: null, last: null, count: 0 };
      row.count += 1;
      if (p.direction !== "out" && (!row.first || p.occurredAt < row.first)) row.first = p.occurredAt;
      if (p.direction === "out" && (!row.last || p.occurredAt > row.last)) row.last = p.occurredAt;
      map.set(p.staffId, row);
    }
    return [...map.entries()].map(([id, r]) => ({ id, ...r })).sort((a, b) => a.name.localeCompare(b.name));
  }, [punches.data]);

  const shiftDate = (days: number) => {
    const d = new Date(`${date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    const next = d.toISOString().slice(0, 10);
    if (next <= istToday()) setDate(next);
  };

  const openEdit = (e: Employee) => {
    setModalError("");
    setEditing(e);
    setForm({
      department: e.department,
      designation: e.designation,
      employmentType: e.employmentType,
      dateOfBirth: ymd(e.dateOfBirth),
      address: e.address,
      emergencyContactName: e.emergencyContactName,
      emergencyContactPhone: e.emergencyContactPhone,
      joiningDate: ymd(e.joiningDate),
      probationEndDate: ymd(e.probationEndDate),
      notes: e.notes,
    });
  };
  const validDate = (v: string) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v);
  const saveProfile = async () => {
    if (!editing) return;
    if (![form.dateOfBirth, form.joiningDate, form.probationEndDate].every((v) => validDate(v ?? ""))) {
      setModalError("Dates must be in YYYY-MM-DD format.");
      return;
    }
    const body = { ...form, dateOfBirth: form.dateOfBirth || null, joiningDate: form.joiningDate || null, probationEndDate: form.probationEndDate || null };
    const ok = await run("profile", `/hrms/employees/${editing.staffId}/profile`, { method: "PUT", body: JSON.stringify(body) }, () => void employees.reload(), "Could not save this profile.");
    if (ok) setEditing(null);
  };

  const savePayroll = async () => {
    if (!payForm) return;
    const amount = payForm.amount.trim() ? Number(payForm.amount) : null;
    if (!payForm.employeeId) return setModalError("Choose an employee.");
    if (payForm.title.trim().length < 2) return setModalError("Enter a short title, e.g. Dec 2026 salary.");
    if (amount !== null && (!Number.isFinite(amount) || amount < 0)) return setModalError("Enter a valid amount.");
    if (!validDate(payForm.entryDate)) return setModalError("Date must be in YYYY-MM-DD format.");
    const ok = await run(
      "payroll",
      "/hrms/records",
      {
        method: "POST",
        body: JSON.stringify({
          module: "payroll",
          employeeId: Number(payForm.employeeId),
          title: payForm.title.trim(),
          description: payForm.description.trim(),
          status: payForm.status,
          entryDate: payForm.entryDate || null,
          amount,
          metadata: {},
        }),
      },
      () => void payroll.reload(),
      "Could not save this payroll record.",
    );
    if (ok) setPayForm(null);
  };

  /* Reports */
  const month = istToday().slice(0, 7);
  const monthLeaves = allLeaves.filter((l) => l.leaveDate.slice(0, 7) === month);
  const byCategory = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of empList) if (e.isActive) m.set(categoryShort(e.staffCategory ?? "") || "Other", (m.get(categoryShort(e.staffCategory ?? "") || "Other") ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [empList]);

  const pendingLeaves = allLeaves.filter((l) => l.status === "pending");
  const openRequests = (selfReq.data ?? []).filter((r) => r.status === "pending" || r.status === "in_progress");

  const leaveCard = (l: Leave) => (
    <View key={l.id} style={crmStyles.rowCard} testID={`hr-leave-${l.id}`}>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <AppText weight="700" size={14} color={S.text}>
            {l.staffName}
          </AppText>
          <AppText size={11.5} color={S.muted}>
            {categoryShort(l.staffCategory ?? "")} · {shortDate(l.leaveDate)}
            {l.gymName ? ` · ${l.gymName}` : ""}
          </AppText>
        </View>
        <StatusChip label={nice(l.status)} tone={tone(l.status)} />
      </View>
      {l.reason ? (
        <AppText size={13} color={S.text}>
          {l.reason}
        </AppText>
      ) : null}
      {l.reviewerNote ? (
        <AppText size={12} color={S.muted}>
          Note: {l.reviewerNote}
        </AppText>
      ) : null}
      {l.status === "pending" && can("hr.leave.manage") ? (
        <View style={styles.row}>
          <PrimaryButton label="Approve" icon="check" small busy={busy === `leave-${l.id}`} onPress={() => void reviewLeave(l, "approved")} testID={`hr-leave-approve-${l.id}`} />
          <PrimaryButton label="Reject" icon="x" small tone="red" onPress={() => { setNote(""); setModalError(""); setRejecting(l); }} testID={`hr-leave-reject-${l.id}`} />
        </View>
      ) : null}
    </View>
  );

  const loadingOrError = (s: { loading: boolean; error: string | null; forbidden: boolean }, what: string) =>
    s.forbidden ? (
      <EmptyState icon="lock" title={`${what} access is off`} body="Ask your admin to switch it on for your account in Staff Management." />
    ) : s.error ? (
      <ErrorText>{s.error}</ErrorText>
    ) : s.loading ? (
      <AppText size={12} color={S.muted}>
        Loading…
      </AppText>
    ) : null;

  return (
    <CrmScreen title="HR Manager" subtitle={home.data?.companyWide ? "All branches" : "Your branch"}>
      <ScrollView contentContainerStyle={crmStyles.list}>
        <ChipRow<Tab>
          value={tab}
          onChange={(t) => { setTab(t); setSearch(""); setError(""); }}
          options={TABS.map((t) => ({
            ...t,
            count: t.value === "leave" ? home.data?.pending.leaves : t.value === "approvals" && home.data ? home.data.pending.leaves + home.data.pending.selfService + home.data.pending.candidates : undefined,
          }))}
          testIDPrefix="hr-tab"
        />
        {error ? <ErrorText>{error}</ErrorText> : null}

        {tab === "leave" ? (
          <>
            <ChipRow
              value={leaveFilter}
              onChange={setLeaveFilter}
              options={[
                { value: "pending", label: "Pending", count: pendingLeaves.length },
                { value: "approved", label: "Approved" },
                { value: "rejected", label: "Rejected" },
              ]}
              testIDPrefix="hr-leave-filter"
            />
            {loadingOrError(leaves, "Leave")}
            {!leaves.loading && !leaves.forbidden && allLeaves.filter((l) => l.status === leaveFilter).length === 0 ? (
              <EmptyState icon="calendar" title={`No ${leaveFilter} leave requests`} body="Staff leave requests appear here." />
            ) : null}
            {allLeaves.filter((l) => l.status === leaveFilter).map(leaveCard)}
          </>
        ) : null}

        {tab === "payroll" ? (
          <>
            <View style={styles.row}>
              <StatTile label="This month" value={!home.data?.payroll ? "—" : home.data.payroll.totalInr === null ? "Hidden" : formatInr(home.data.payroll.totalInr)} tone="green" />
              <StatTile label="Employees paid" value={home.data?.payroll?.employees ?? "—"} />
            </View>
            {!salary ? (
              <AppText size={11.5} color={S.muted}>
                Salary amounts are hidden for your account.
              </AppText>
            ) : null}
            {can("hr.payroll.manage") ? (
              <PrimaryButton
                label="Add payroll record"
                icon="plus"
                onPress={() => {
                  setModalError("");
                  setPayForm({ employeeId: "", title: "", description: "", status: "pending", entryDate: istToday(), amount: "" });
                }}
                testID="hr-payroll-add"
              />
            ) : null}
            {loadingOrError(payroll, "Payroll")}
            {!payroll.loading && !payroll.forbidden && (payroll.data ?? []).length === 0 ? <EmptyState icon="database" title="No payroll records yet" body="Payroll records you add appear here." /> : null}
            {(payroll.data ?? []).map((r) => (
              <Pressable
                key={r.id}
                style={crmStyles.rowCard}
                onPress={() => {
                  if (!can("hr.payroll.manage")) return;
                  setModalError("");
                  setRecordStatus(r.status);
                  setRecordEdit(r);
                }}
                testID={`hr-payroll-${r.id}`}
              >
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <AppText weight="700" size={14} color={S.text}>
                      {r.employeeName}
                    </AppText>
                    <AppText size={11.5} color={S.muted}>
                      {r.title}
                      {r.entryDate ? ` · ${shortDate(ymd(r.entryDate))}` : ""}
                    </AppText>
                  </View>
                  <View style={{ alignItems: "flex-end", gap: 4 }}>
                    <AppText weight="700" size={14} color={S.text}>
                      {r.amount === null ? "—" : formatInr(r.amount)}
                    </AppText>
                    <StatusChip label={nice(r.status)} tone={tone(r.status)} />
                  </View>
                </View>
              </Pressable>
            ))}
          </>
        ) : null}

        {tab === "attendance" ? (
          <>
            <View style={[crmStyles.rowCard, styles.row]}>
              <Pressable onPress={() => shiftDate(-1)} hitSlop={10} testID="hr-att-prev">
                <Feather name="chevron-left" size={20} color={S.text} />
              </Pressable>
              <AppText weight="700" size={14} color={S.text} style={{ flex: 1, textAlign: "center" }}>
                {date === istToday() ? "Today" : shortDate(date)}
              </AppText>
              <Pressable onPress={() => shiftDate(1)} hitSlop={10} disabled={date >= istToday()} testID="hr-att-next">
                <Feather name="chevron-right" size={20} color={date >= istToday() ? S.border : S.text} />
              </Pressable>
            </View>
            <View style={styles.row}>
              <StatTile label="Present" value={attendanceRows.length} tone="green" />
              <StatTile label="Team" value={home.data?.team ?? "—"} />
              <StatTile label="Not in" value={home.data ? Math.max(home.data.team - attendanceRows.length, 0) : "—"} tone="red" />
            </View>
            {loadingOrError(punches, "Attendance")}
            {!punches.loading && !punches.forbidden && attendanceRows.length === 0 ? <EmptyState icon="clock" title="No check-ins for this day" body="Biometric and kiosk punches appear here." /> : null}
            {attendanceRows.map((r) => (
              <View key={r.id} style={[crmStyles.rowCard, styles.row]}>
                <View style={{ flex: 1 }}>
                  <AppText weight="700" size={13.5} color={S.text}>
                    {r.name}
                  </AppText>
                  <AppText size={11.5} color={S.muted}>
                    In {istTime(r.first)} · Out {istTime(r.last)} · {r.count} punch{r.count === 1 ? "" : "es"}
                  </AppText>
                </View>
                <StatusChip label={r.last ? "Left" : "Present"} tone={r.last ? "blue" : "green"} />
              </View>
            ))}
          </>
        ) : null}

        {tab === "employees" || tab === "directory" ? (
          <>
            <SearchBox value={search} onChange={setSearch} placeholder="Search name, role, branch, code" />
            {tab === "employees" ? (
              <ChipRow
                value={empFilter}
                onChange={setEmpFilter}
                options={[
                  { value: "active", label: "Active", count: empList.filter((e) => e.isActive).length },
                  { value: "inactive", label: "Inactive" },
                  { value: "all", label: "All" },
                ]}
                testIDPrefix="hr-emp-filter"
              />
            ) : null}
            {loadingOrError(employees, "Employee")}
            {!employees.loading && !employees.forbidden && filteredEmployees.length === 0 ? <EmptyState icon="users" title="No employees found" body="Try a different search." /> : null}
            {filteredEmployees.map((e) => (
              <View key={e.staffId} style={crmStyles.rowCard} testID={`hr-emp-${e.staffId}`}>
                <View style={styles.row}>
                  <View style={styles.avatar}>
                    <AppText weight="700" size={13} color={S.greenDeep}>
                      {e.name.slice(0, 1).toUpperCase()}
                    </AppText>
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppText weight="700" size={14} color={S.text}>
                      {e.name}
                    </AppText>
                    <AppText size={11.5} color={S.muted}>
                      {e.designation || categoryShort(e.staffCategory ?? "") || "Role not set"} · {e.gymName || "Corporate"}
                    </AppText>
                  </View>
                  {tab === "employees" ? <StatusChip label={e.isActive ? "Active" : "Inactive"} tone={e.isActive ? "green" : "grey"} /> : null}
                </View>
                {tab === "employees" ? (
                  <>
                    <AppText size={11.5} color={S.muted}>
                      {[e.employeeCode ? `Code ${e.employeeCode}` : null, e.department || null, nice(e.employmentType), e.joiningDate ? `Joined ${shortDate(ymd(e.joiningDate))}` : null, e.probationEndDate ? `Probation till ${shortDate(ymd(e.probationEndDate))}` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </AppText>
                    {can("hr.employees.manage") ? (
                      <View style={styles.row}>
                        <PrimaryButton label="Edit profile" icon="edit-2" small tone="light" onPress={() => openEdit(e)} testID={`hr-emp-edit-${e.staffId}`} />
                      </View>
                    ) : null}
                  </>
                ) : (
                  <View style={styles.row}>
                    {e.email ? <Contact icon="mail" label={e.email} onPress={() => void Linking.openURL(`mailto:${e.email}`)} /> : null}
                    {e.emergencyContactPhone ? <Contact icon="phone" label="Emergency" onPress={() => void Linking.openURL(`tel:${e.emergencyContactPhone}`)} /> : null}
                  </View>
                )}
              </View>
            ))}
          </>
        ) : null}

        {tab === "reports" ? (
          <>
            <SectionTitle>Headcount</SectionTitle>
            <View style={styles.row}>
              <StatTile label="Team strength" value={home.data?.team ?? "—"} tone="green" />
              <StatTile label="New joinees" value={home.data?.newJoinees ?? "—"} />
              <StatTile label="Exits" value={home.data?.exits ?? "—"} tone="red" />
            </View>
            {employees.forbidden ? null : (
              <View style={crmStyles.rowCard}>
                <AppText weight="700" size={13} color={S.text}>
                  Active staff by role
                </AppText>
                {byCategory.length === 0 ? (
                  <AppText size={12} color={S.muted}>
                    {employees.loading ? "Loading…" : "No active staff."}
                  </AppText>
                ) : (
                  byCategory.map(([label, n]) => <Bar key={label} label={label} value={n} max={byCategory[0][1]} />)
                )}
              </View>
            )}
            <SectionTitle>Leave this month</SectionTitle>
            {leaves.forbidden ? (
              <AppText size={12} color={S.muted}>
                Leave review access is off for your account.
              </AppText>
            ) : (
              <View style={styles.row}>
                <StatTile label="Requested" value={monthLeaves.length} />
                <StatTile label="Approved" value={monthLeaves.filter((l) => l.status === "approved").length} tone="green" />
                <StatTile label="Rejected" value={monthLeaves.filter((l) => l.status === "rejected").length} tone="red" />
              </View>
            )}
            <SectionTitle>Attendance today</SectionTitle>
            <View style={styles.row}>
              <StatTile label="Present" value={home.data?.attendance.present ?? "—"} tone="green" />
              <StatTile label="Attendance" value={home.data?.attendance.pct != null ? `${home.data.attendance.pct}%` : "—"} />
              <StatTile label="On leave" value={home.data?.onLeave ?? "—"} tone="amber" />
            </View>
            <SectionTitle>Recent exits</SectionTitle>
            {exits.forbidden ? (
              <AppText size={12} color={S.muted}>
                Exit records access is off for your account.
              </AppText>
            ) : (exits.data ?? []).length === 0 ? (
              <AppText size={12} color={S.muted}>
                {exits.loading ? "Loading…" : "No exit records."}
              </AppText>
            ) : (
              (exits.data ?? []).slice(0, 10).map((r) => (
                <View key={r.id} style={[crmStyles.rowCard, styles.row]}>
                  <View style={{ flex: 1 }}>
                    <AppText weight="700" size={13.5} color={S.text}>
                      {r.employeeName}
                    </AppText>
                    <AppText size={11.5} color={S.muted}>
                      {r.title}
                      {r.entryDate ? ` · ${shortDate(ymd(r.entryDate))}` : ""}
                    </AppText>
                  </View>
                  <StatusChip label={nice(r.status)} tone={tone(r.status)} />
                </View>
              ))
            )}
          </>
        ) : null}

        {tab === "approvals" ? (
          <>
            <SectionTitle>Leave requests ({pendingLeaves.length})</SectionTitle>
            {loadingOrError(leaves, "Leave")}
            {!leaves.forbidden && !leaves.loading && pendingLeaves.length === 0 ? (
              <AppText size={12} color={S.muted}>
                No pending leave requests.
              </AppText>
            ) : null}
            {pendingLeaves.map(leaveCard)}
            <SectionTitle>Employee requests ({openRequests.length})</SectionTitle>
            {loadingOrError(selfReq, "Employee request")}
            {!selfReq.forbidden && !selfReq.loading && openRequests.length === 0 ? (
              <AppText size={12} color={S.muted}>
                No open employee requests.
              </AppText>
            ) : null}
            {openRequests.map((r) => (
              <View key={r.id} style={crmStyles.rowCard} testID={`hr-req-${r.id}`}>
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <AppText weight="700" size={14} color={S.text}>
                      {r.title}
                    </AppText>
                    <AppText size={11.5} color={S.muted}>
                      {r.employeeName} · {shortDate(ymd(r.createdAt))}
                    </AppText>
                  </View>
                  <StatusChip label={nice(r.status)} tone={tone(r.status)} />
                </View>
                {r.description ? (
                  <AppText size={13} color={S.text}>
                    {r.description}
                  </AppText>
                ) : null}
                {can("hr.self_service.manage") ? (
                  <View style={styles.row}>
                    {r.status === "pending" ? <PrimaryButton label="Start" icon="play" small tone="light" busy={busy === `rec-${r.id}`} onPress={() => void updateRecordStatus(r, "in_progress", selfReq.reload)} /> : null}
                    <PrimaryButton label="Complete" icon="check" small busy={busy === `rec-${r.id}`} onPress={() => void updateRecordStatus(r, "completed", selfReq.reload)} />
                    <PrimaryButton label="Reject" icon="x" small tone="red" onPress={() => void updateRecordStatus(r, "rejected", selfReq.reload)} />
                  </View>
                ) : null}
              </View>
            ))}
            <SectionTitle>Hiring decisions</SectionTitle>
            <View style={crmStyles.rowCard}>
              <AppText size={12.5} color={S.text}>
                {home.data?.pending.candidates ? `${home.data.pending.candidates} candidate decision${home.data.pending.candidates === 1 ? "" : "s"} waiting.` : "No candidate decisions waiting."} Record hiring decisions in the HR workspace on the website (Iconic People).
              </AppText>
            </View>
          </>
        ) : null}

        {tab === "settings" ? (
          <>
            <SectionTitle>Your HR access</SectionTitle>
            <View style={crmStyles.rowCard}>
              <AppText size={12.5} color={S.text}>
                Scope: {home.data?.companyWide ? "All branches (company-wide)" : "Your assigned branch only"}
              </AppText>
              <AppText size={12.5} color={S.text}>
                Salary amounts: {salary ? "Visible" : "Hidden"}
              </AppText>
            </View>
            {home.forbidden ? <EmptyState icon="lock" title="HR access is off" body="Ask your admin to switch on the HR dashboard for your account." /> : null}
            {Object.entries(PERMISSION_LABELS).map(([key, label]) => (
              <View key={key} style={[crmStyles.rowCard, styles.row]}>
                <AppText size={13} color={S.text} style={{ flex: 1 }}>
                  {label}
                </AppText>
                <StatusChip label={can(key) ? "On" : "Off"} tone={can(key) ? "green" : "grey"} />
              </View>
            ))}
            <AppText size={11.5} color={S.muted}>
              Only the central admin can change these switches, in Admin → Staff Management.
            </AppText>
          </>
        ) : null}
      </ScrollView>

      <FormModal
        visible={!!rejecting}
        title={rejecting ? `Reject leave · ${rejecting.staffName}` : "Reject leave"}
        onClose={() => setRejecting(null)}
        footer={
          <PrimaryButton
            label="Reject request"
            tone="red"
            icon="x"
            busy={!!rejecting && busy === `leave-${rejecting.id}`}
            onPress={async () => {
              if (!rejecting) return;
              if (note.trim().length < 2) return setModalError("Add a short reason for the employee.");
              if (await reviewLeave(rejecting, "rejected", note.trim())) setRejecting(null);
            }}
            testID="hr-confirm-reject"
          />
        }
      >
        <Field label="Reason" required value={note} onChange={setNote} multiline maxLength={500} testID="hr-reject-note" />
        {modalError ? <ErrorText>{modalError}</ErrorText> : null}
      </FormModal>

      <FormModal
        visible={!!editing}
        title={editing ? `Edit profile · ${editing.name}` : "Edit profile"}
        onClose={() => setEditing(null)}
        footer={<PrimaryButton label="Save profile" icon="check" busy={busy === "profile"} onPress={() => void saveProfile()} testID="hr-profile-save" />}
      >
        <Field label="Designation" value={form.designation ?? ""} onChange={(v) => setForm({ ...form, designation: v })} maxLength={120} />
        <Field label="Department" value={form.department ?? ""} onChange={(v) => setForm({ ...form, department: v })} maxLength={120} />
        <SelectField label="Employment type" value={form.employmentType ?? "full_time"} options={EMPLOYMENT} onChange={(v) => setForm({ ...form, employmentType: v })} />
        <Field label="Joining date" placeholder="YYYY-MM-DD" value={form.joiningDate ?? ""} onChange={(v) => setForm({ ...form, joiningDate: v })} maxLength={10} />
        <Field label="Probation end date" placeholder="YYYY-MM-DD" value={form.probationEndDate ?? ""} onChange={(v) => setForm({ ...form, probationEndDate: v })} maxLength={10} />
        <Field label="Date of birth" placeholder="YYYY-MM-DD" value={form.dateOfBirth ?? ""} onChange={(v) => setForm({ ...form, dateOfBirth: v })} maxLength={10} />
        <Field label="Address" value={form.address ?? ""} onChange={(v) => setForm({ ...form, address: v })} multiline maxLength={500} />
        <Field label="Emergency contact name" value={form.emergencyContactName ?? ""} onChange={(v) => setForm({ ...form, emergencyContactName: v })} maxLength={120} />
        <Field label="Emergency contact phone" keyboardType="phone-pad" value={form.emergencyContactPhone ?? ""} onChange={(v) => setForm({ ...form, emergencyContactPhone: v })} maxLength={20} />
        <Field label="Notes" value={form.notes ?? ""} onChange={(v) => setForm({ ...form, notes: v })} multiline maxLength={1000} />
        {modalError ? <ErrorText>{modalError}</ErrorText> : null}
      </FormModal>

      <FormModal
        visible={!!payForm}
        title="Add payroll record"
        onClose={() => setPayForm(null)}
        footer={<PrimaryButton label="Save record" icon="check" busy={busy === "payroll"} onPress={() => void savePayroll()} testID="hr-payroll-save" />}
      >
        {payForm ? (
          <>
            <SelectField
              label="Employee"
              required
              value={payForm.employeeId}
              options={empList.filter((e) => e.isActive).map((e) => ({ value: String(e.staffId), label: `${e.name} · ${e.gymName || "Corporate"}` }))}
              onChange={(v) => setPayForm({ ...payForm, employeeId: v })}
              placeholder="Select employee"
            />
            <Field label="Title" required placeholder="e.g. Dec 2026 salary" value={payForm.title} onChange={(v) => setPayForm({ ...payForm, title: v })} maxLength={160} />
            <Field label="Pay date" placeholder="YYYY-MM-DD" value={payForm.entryDate} onChange={(v) => setPayForm({ ...payForm, entryDate: v })} maxLength={10} />
            {can("hr.salary.manage") ? (
              <Field label="Amount (₹)" keyboardType="numeric" value={payForm.amount} onChange={(v) => setPayForm({ ...payForm, amount: v.replace(/[^0-9.]/g, "") })} />
            ) : (
              <AppText size={11.5} color={S.muted}>
                Amounts need salary management access.
              </AppText>
            )}
            <SelectField label="Status" value={payForm.status} options={RECORD_STATUSES} onChange={(v) => setPayForm({ ...payForm, status: v })} />
            <Field label="Notes" value={payForm.description} onChange={(v) => setPayForm({ ...payForm, description: v })} multiline maxLength={2000} />
            {modalError ? <ErrorText>{modalError}</ErrorText> : null}
          </>
        ) : null}
      </FormModal>

      <FormModal
        visible={!!recordEdit}
        title={recordEdit ? `Payroll · ${recordEdit.employeeName}` : "Payroll"}
        onClose={() => setRecordEdit(null)}
        footer={
          <PrimaryButton
            label="Update status"
            icon="check"
            busy={!!recordEdit && busy === `rec-${recordEdit.id}`}
            onPress={async () => {
              if (!recordEdit) return;
              if (await updateRecordStatus(recordEdit, recordStatus, payroll.reload)) setRecordEdit(null);
            }}
            testID="hr-payroll-status-save"
          />
        }
      >
        {recordEdit ? (
          <>
            <AppText size={13} color={S.text}>
              {recordEdit.title} {recordEdit.amount !== null ? `· ${formatInr(recordEdit.amount)}` : ""}
            </AppText>
            <SelectField label="Status" value={recordStatus} options={RECORD_STATUSES} onChange={setRecordStatus} />
            {modalError ? <ErrorText>{modalError}</ErrorText> : null}
          </>
        ) : null}
      </FormModal>
    </CrmScreen>
  );
}

function Contact({ icon, label, onPress }: { icon: FeatherName; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.contact} hitSlop={6}>
      <Feather name={icon} size={13} color={S.green} />
      <AppText size={11.5} color={S.text} numberOfLines={1} style={{ flexShrink: 1 }}>
        {label}
      </AppText>
    </Pressable>
  );
}

function Bar({ label, value, max }: { label: string; value: number; max: number }) {
  return (
    <View style={{ gap: 3 }}>
      <View style={styles.row}>
        <AppText size={12} color={S.text} style={{ flex: 1 }}>
          {label}
        </AppText>
        <AppText weight="700" size={12} color={S.text}>
          {value}
        </AppText>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${max > 0 ? (value / max) * 100 : 0}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  avatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  contact: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: S.greenSoft, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6, maxWidth: "70%" },
  track: { height: 6, borderRadius: 3, backgroundColor: S.greenSoft, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3, backgroundColor: S.green },
});
