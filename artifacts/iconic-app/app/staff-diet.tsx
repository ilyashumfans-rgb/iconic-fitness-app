import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import {
  ChipRow,
  confirmAsk,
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
import {
  APPT_STATUS,
  GOAL_ICON,
  GOAL_LABEL,
  PROGRESS_LABEL,
  type DietAppointment,
  type DietGoal,
  type DietHomeData,
  type ProgressStatus,
} from "@/components/staff-dashboard/DietHome";
import { errorOf, shortDate } from "@/components/staff-dashboard/fm";
import { S, istToday, useStaffJson } from "@/components/staff-dashboard/shared";
import { istTime, StatusChip, useStaffMe } from "@/components/staff-dashboard/studio";
import { staffFetch } from "@/lib/staffSession";

type Tab = "appointments" | "plans" | "consultations" | "clients" | "progress" | "goals" | "meals" | "reports";
const TABS: { value: Tab; label: string }[] = [
  { value: "appointments", label: "Appointments" },
  { value: "clients", label: "My Clients" },
  { value: "plans", label: "Diet Plans" },
  { value: "consultations", label: "Consultations" },
  { value: "progress", label: "Progress" },
  { value: "goals", label: "Goals & Targets" },
  { value: "meals", label: "Meal Library" },
  { value: "reports", label: "Reports" },
];

type Client = {
  id: number;
  memberName: string;
  mobile: string;
  goal: DietGoal;
  program: string;
  startWeight: number | null;
  targetWeight: number | null;
  currentWeight: number | null;
  heightCm: number | null;
  progressStatus: ProgressStatus;
  goalAchievedAt: string | null;
  isActive: boolean;
  notes: string;
  lastAdherence: number | null;
  lastCheckIn: string | null;
  plansIssued: number;
  nextAppointment: string | null;
};
type ProgressRow = { id: number; clientId?: number; memberName?: string; recordedOn: string; weightKg: number | null; bodyFatPct: number | null; adherencePct: number | null; note: string };
type Plan = { id: number; title: string; content: string; createdAt: string; clientId?: number | null; memberName?: string; goal?: DietGoal | null };
type ClientDetail = { client: Client; progress: ProgressRow[]; plans: Plan[]; appointments: DietAppointment[] };
type Meal = { id: number; name: string; goal: DietGoal; mealTime: string; calories: number | null; proteinG: number | null; content: string; staffId: number; staffName: string | null };
type Reports = {
  months: { month: string; newClients: number; consultations: number; noShows: number; plansIssued: number; checkIns: number; avgAdherence: number | null; goalsAchieved: number }[];
  byGoal: { goal: DietGoal; clients: number; avgChange: number | null }[];
};

const GOAL_OPTIONS = (Object.keys(GOAL_LABEL) as DietGoal[]).map((g) => ({ value: g, label: GOAL_LABEL[g] }));
const MODE_LABEL: Record<DietAppointment["mode"], string> = { in_person: "In person", online: "Online", call: "Phone call" };
const MEAL_TIME_LABEL: Record<string, string> = {
  breakfast: "Breakfast",
  mid_morning: "Mid-morning",
  lunch: "Lunch",
  evening_snack: "Evening snack",
  dinner: "Dinner",
  full_day: "Full-day plan",
};
const STATUS_COLOR: Record<ProgressStatus, "green" | "orange" | "red"> = { on_track: "green", improving: "orange", needs_focus: "red" };
const istDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));
const when = (iso: string) => `${shortDate(istDay(iso))} · ${istTime(iso)}`;
const kg = (n: number | null) => (n === null ? "—" : `${Math.round(n * 10) / 10} kg`);
const num = (v: string) => (v.trim() === "" ? null : Number(v));
const monthName = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}`;
};

/** Progress toward the target weight, 0–100 (null when start/target/current are not all known). */
function goalPct(c: Client): number | null {
  if (c.goalAchievedAt) return 100;
  if (c.startWeight === null || c.targetWeight === null || c.currentWeight === null || c.startWeight === c.targetWeight) return null;
  const pct = ((c.startWeight - c.currentWeight) / (c.startWeight - c.targetWeight)) * 100;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

type Form = Record<string, string>;

/** Dietician desk: appointments, clients, diet plans, consultations, progress, goals, meal library and reports. */
export default function StaffDietScreen() {
  const params = useLocalSearchParams<{ tab?: string; open?: string }>();
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.value === params.tab) ? (params.tab as Tab) : "appointments");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [modalError, setModalError] = useState("");
  const { me } = useStaffMe();

  const home = useStaffJson<DietHomeData>("/diet/desk/home");
  const clients = useStaffJson<Client[]>("/diet/desk/clients");
  const appts = useStaffJson<DietAppointment[]>(tab === "appointments" || tab === "consultations" ? "/diet/desk/appointments" : null);
  const plans = useStaffJson<Plan[]>(tab === "plans" ? "/diet/desk/plans" : null);
  const progress = useStaffJson<ProgressRow[]>(tab === "progress" ? "/diet/desk/progress" : null);
  const meals = useStaffJson<Meal[]>("/diet/desk/meals");
  const reports = useStaffJson<Reports>(tab === "reports" ? "/diet/desk/reports" : null);

  const [detail, setDetail] = useState<ClientDetail | null>(null);
  const [appt, setAppt] = useState<DietAppointment | null>(null);
  const [apptNote, setApptNote] = useState("");
  const [clientForm, setClientForm] = useState<(Form & { id?: string }) | null>(null);
  const [memberQuery, setMemberQuery] = useState("");
  const [memberHits, setMemberHits] = useState<{ name: string; mobile: string; status: string }[]>([]);
  const [progressForm, setProgressForm] = useState<(Form & { clientId: string; clientName: string }) | null>(null);
  const [apptForm, setApptForm] = useState<Form | null>(null);
  const [planForm, setPlanForm] = useState<Form | null>(null);
  const [mealForm, setMealForm] = useState<(Form & { id?: string }) | null>(null);

  const forbidden = home.forbidden;
  const allClients = clients.data ?? [];
  const activeClients = allClients.filter((c) => c.isActive);
  const clientOptions = activeClients.map((c) => ({ value: String(c.id), label: `${c.memberName} · ${c.mobile}` }));
  const q = search.trim().toLowerCase();

  const reloadAll = () => {
    void home.reload();
    void clients.reload();
    void appts.reload();
    void plans.reload();
    void progress.reload();
    void meals.reload();
    void reports.reload();
  };

  // Deep link from Home "Today's Appointments".
  useEffect(() => {
    if (!params.open || !appts.data) return;
    const a = appts.data.find((x) => `${x.origin}-${x.id}` === params.open);
    if (a) {
      setApptNote("");
      setModalError("");
      setAppt(a);
    }
  }, [params.open, appts.data]);

  // Branch member lookup while adding a client.
  useEffect(() => {
    if (!clientForm || clientForm.id || memberQuery.trim().length < 2) {
      setMemberHits([]);
      return;
    }
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const res = await staffFetch(`/diet/desk/member-search?q=${encodeURIComponent(memberQuery.trim())}`);
        if (live && res.ok) setMemberHits(await res.json());
      } catch {
        // lookup is optional; manual entry still works
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [memberQuery, clientForm]);

  const send = async (key: string, path: string, method: string, body?: unknown): Promise<Response | null> => {
    setBusy(key);
    setModalError("");
    try {
      const res = await staffFetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
      if (!res.ok) {
        setModalError(await errorOf(res, "Could not save right now."));
        return null;
      }
      return res;
    } catch {
      setModalError("Network problem — please try again.");
      return null;
    } finally {
      setBusy(null);
    }
  };

  const openClient = async (id: number) => {
    setModalError("");
    const res = await send(`open-${id}`, `/diet/desk/clients/${id}`, "GET");
    if (res) setDetail((await res.json()) as ClientDetail);
  };

  /* ── Actions ── */
  const saveClient = async () => {
    if (!clientForm) return;
    const f = clientForm;
    if (f.memberName.trim().length < 2) return setModalError("Enter the member's name.");
    if (!f.id && f.mobile.replace(/\D/g, "").length < 10) return setModalError("Enter a 10-digit mobile number.");
    const body: Record<string, unknown> = {
      memberName: f.memberName.trim(),
      goal: f.goal,
      program: f.program.trim(),
      startWeight: num(f.startWeight),
      targetWeight: num(f.targetWeight),
      heightCm: num(f.heightCm),
      notes: f.notes.trim(),
    };
    for (const k of ["startWeight", "targetWeight", "heightCm"]) {
      if (body[k] !== null && !Number.isFinite(body[k] as number)) return setModalError("Weights and height must be numbers.");
    }
    if (!f.id) body.mobile = f.mobile;
    const res = await send("client", f.id ? `/diet/desk/clients/${f.id}` : "/diet/desk/clients", f.id ? "PATCH" : "POST", body);
    if (!res) return;
    const saved = (await res.json()) as Client;
    setClientForm(null);
    reloadAll();
    if (f.id) void openClient(saved.id);
  };

  const patchClient = async (c: Client, body: Record<string, unknown>) => {
    const res = await send(`patch-${c.id}`, `/diet/desk/clients/${c.id}`, "PATCH", body);
    if (!res) return;
    reloadAll();
    void openClient(c.id);
  };

  const saveProgress = async () => {
    if (!progressForm) return;
    const f = progressForm;
    const body = {
      recordedOn: f.recordedOn || undefined,
      weightKg: num(f.weightKg),
      bodyFatPct: num(f.bodyFatPct),
      adherencePct: num(f.adherencePct),
      note: f.note.trim(),
    };
    if ([body.weightKg, body.bodyFatPct, body.adherencePct].some((v) => v !== null && !Number.isFinite(v))) return setModalError("Use numbers only.");
    if (body.adherencePct !== null && (!Number.isInteger(body.adherencePct) || body.adherencePct < 0 || body.adherencePct > 100))
      return setModalError("Plan adherence is a whole number from 0 to 100.");
    if (f.recordedOn && !/^\d{4}-\d{2}-\d{2}$/.test(f.recordedOn)) return setModalError("Date must look like 2026-12-09.");
    const res = await send("progress", `/diet/desk/clients/${f.clientId}/progress`, "POST", body);
    if (!res) return;
    setProgressForm(null);
    reloadAll();
  };

  const saveAppointment = async () => {
    if (!apptForm) return;
    const f = apptForm;
    if (!f.clientId) return setModalError("Choose a client.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(f.time)) return setModalError("Enter the date as 2026-12-09 and time as 10:30.");
    const res = await send("appt", "/diet/desk/appointments", "POST", {
      clientId: Number(f.clientId),
      scheduledAt: `${f.date}T${f.time}:00+05:30`,
      mode: f.mode,
      notes: f.notes.trim(),
    });
    if (!res) return;
    setApptForm(null);
    setTab("appointments");
    reloadAll();
  };

  const actOnAppt = async (a: DietAppointment, action: "confirm" | "complete" | "cancel" | "no_show") => {
    if (action === "complete" && apptNote.trim().length < 3) return setModalError("Write a short consultation note first.");
    if (action === "cancel" && !apptNote.trim()) return setModalError("Write the cancellation reason in the note box.");
    if (action === "no_show" && !(await confirmAsk("Mark as no-show?", `${a.memberName} did not attend.`, "Mark no-show"))) return;
    const body = action === "complete" ? { action, note: apptNote.trim() } : action === "cancel" ? { action, reason: apptNote.trim() } : { action };
    const res = await send(`appt-${action}`, `/diet/desk/appointments/${a.origin}/${a.id}/action`, "POST", body);
    if (!res) return;
    setAppt(null);
    setApptNote("");
    reloadAll();
  };

  const savePlan = async () => {
    if (!planForm) return;
    if (!planForm.clientId) return setModalError("Choose a client.");
    if (planForm.title.trim().length < 3) return setModalError("Give the plan a title.");
    if (planForm.content.trim().length < 10) return setModalError("Write the plan (meals, timings, portions).");
    const res = await send("plan", "/diet/desk/plans", "POST", { clientId: Number(planForm.clientId), title: planForm.title.trim(), content: planForm.content.trim() });
    if (!res) return;
    setPlanForm(null);
    reloadAll();
  };

  const saveMeal = async () => {
    if (!mealForm) return;
    const f = mealForm;
    if (f.name.trim().length < 2) return setModalError("Enter a meal name.");
    if (f.content.trim().length < 3) return setModalError("Enter what the meal contains.");
    const calories = num(f.calories);
    const proteinG = num(f.proteinG);
    if ((calories !== null && !Number.isInteger(calories)) || (proteinG !== null && !Number.isInteger(proteinG))) return setModalError("Calories and protein are whole numbers.");
    const res = await send("meal", f.id ? `/diet/desk/meals/${f.id}` : "/diet/desk/meals", f.id ? "PATCH" : "POST", {
      name: f.name.trim(),
      goal: f.goal,
      mealTime: f.mealTime,
      calories,
      proteinG,
      content: f.content.trim(),
    });
    if (!res) return;
    setMealForm(null);
    reloadAll();
  };

  const deleteMeal = async (m: Meal) => {
    if (!(await confirmAsk("Delete meal?", `Remove "${m.name}" from the library?`, "Delete"))) return;
    const res = await send("meal-del", `/diet/desk/meals/${m.id}`, "DELETE");
    if (!res) return;
    setMealForm(null);
    reloadAll();
  };

  const newClient = () => {
    setModalError("");
    setMemberQuery("");
    setClientForm({ memberName: "", mobile: "", goal: "weight_management", program: "", startWeight: "", targetWeight: "", heightCm: "", notes: "" });
  };
  const newAppt = (clientId = "") => {
    setModalError("");
    setApptForm({ clientId, date: istToday(), time: "", mode: "in_person", notes: "" });
  };
  const newPlan = (clientId = "") => {
    setModalError("");
    const c = activeClients.find((x) => String(x.id) === clientId);
    setPlanForm({ clientId, title: c ? `${c.program || GOAL_LABEL[c.goal]} – diet plan` : "", content: "", mealId: "" });
  };
  const newProgress = (c: Client) => {
    setModalError("");
    setProgressForm({ clientId: String(c.id), clientName: c.memberName, recordedOn: istToday(), weightKg: "", bodyFatPct: "", adherencePct: "", note: "" });
  };

  /* ── Derived lists ── */
  const now = Date.now();
  const allAppts = appts.data ?? [];
  const upcoming = allAppts.filter((a) => (a.status === "scheduled" || a.status === "confirmed") && new Date(a.scheduledAt).getTime() > now - 3 * 3600_000);
  const overdue = allAppts.filter((a) => (a.status === "scheduled" || a.status === "confirmed") && new Date(a.scheduledAt).getTime() <= now - 3 * 3600_000);
  const history = allAppts.filter((a) => a.status === "completed" || a.status === "no_show" || a.status === "cancelled").reverse();

  const filteredClients = useMemo(
    () =>
      allClients
        .filter((c) => (filter === "inactive" ? !c.isActive : c.isActive))
        .filter((c) => filter === "all" || filter === "inactive" || c.progressStatus === filter || c.goal === filter)
        .filter((c) => !q || [c.memberName, c.mobile, c.program].some((v) => v.toLowerCase().includes(q))),
    [allClients, filter, q],
  );
  const dueCheckIns = activeClients.filter((c) => !c.lastCheckIn || (now - new Date(`${c.lastCheckIn}T12:00:00+05:30`).getTime()) / 86400_000 > 14);

  const clientCard = (c: Client, extra?: React.ReactNode) => (
    <Pressable key={c.id} style={crmStyles.rowCard} onPress={() => void openClient(c.id)} testID={`diet-client-${c.id}`}>
      <View style={styles.row}>
        <View style={styles.icon}>
          <Feather name={GOAL_ICON[c.goal]} size={17} color={S.green} />
        </View>
        <View style={{ flex: 1 }}>
          <AppText weight="700" size={14} color={S.text} numberOfLines={1}>
            {c.memberName}
          </AppText>
          <AppText size={11.5} color={S.muted} numberOfLines={1}>
            {c.program || GOAL_LABEL[c.goal]} · {c.mobile}
          </AppText>
        </View>
        {c.goalAchievedAt ? <StatusChip label="Goal achieved" tone="blue" /> : <StatusChip label={PROGRESS_LABEL[c.progressStatus]} tone={STATUS_COLOR[c.progressStatus]} />}
      </View>
      {extra}
    </Pressable>
  );

  const apptCard = (a: DietAppointment) => (
    <Pressable
      key={`${a.origin}-${a.id}`}
      style={crmStyles.rowCard}
      onPress={() => {
        setApptNote("");
        setModalError("");
        setAppt(a);
      }}
      testID={`diet-appt-${a.origin}-${a.id}`}
    >
      <View style={styles.row}>
        <View style={styles.icon}>
          <Feather name={a.mode === "online" ? "video" : a.mode === "call" ? "phone" : "user"} size={17} color={S.green} />
        </View>
        <View style={{ flex: 1 }}>
          <AppText weight="700" size={14} color={S.text} numberOfLines={1}>
            {a.memberName}
          </AppText>
          <AppText size={11.5} color={S.muted} numberOfLines={1}>
            {when(a.scheduledAt)} · {MODE_LABEL[a.mode]}
            {a.origin === "assigned" ? " · booked by branch" : ""}
          </AppText>
        </View>
        <StatusChip label={APPT_STATUS[a.status].label} tone={APPT_STATUS[a.status].tone} />
      </View>
      {a.outcomeNote ? (
        <AppText size={12} color={S.text} numberOfLines={3}>
          {a.outcomeNote}
        </AppText>
      ) : null}
      {a.status === "cancelled" && a.cancelReason ? (
        <AppText size={11.5} color={S.muted} numberOfLines={2}>
          Reason: {a.cancelReason}
        </AppText>
      ) : null}
    </Pressable>
  );

  const plusAction = (): (() => void) | null => {
    if (tab === "clients" || tab === "goals") return newClient;
    if (tab === "appointments" || tab === "consultations") return () => newAppt();
    if (tab === "plans") return () => newPlan();
    if (tab === "meals")
      return () => {
        setModalError("");
        setMealForm({ name: "", goal: "weight_management", mealTime: "breakfast", calories: "", proteinG: "", content: "" });
      };
    return null;
  };
  const plus = plusAction();

  return (
    <CrmScreen
      title="Dietician Desk"
      subtitle={home.data?.gymName ?? me?.gymName ?? "Your branch"}
      right={
        !forbidden && plus ? (
          <Pressable onPress={plus} hitSlop={8} testID="diet-new">
            <Feather name="plus-circle" size={24} color={S.green} />
          </Pressable>
        ) : undefined
      }
    >
      <ScrollView contentContainerStyle={crmStyles.list}>
        {forbidden ? <EmptyState icon="lock" title="Dieticians only" body="This desk opens for staff in the Dietician category." /> : null}
        <ChipRow<Tab>
          value={tab}
          onChange={(t) => {
            setTab(t);
            setSearch("");
            setFilter("all");
          }}
          options={TABS.map((t) => ({
            ...t,
            count: t.value === "appointments" ? home.data?.tiles.upcoming || undefined : t.value === "progress" ? home.data?.tiles.checkInsDue || undefined : undefined,
          }))}
          testIDPrefix="diet-tab"
        />

        {/* Appointments */}
        {tab === "appointments" && !forbidden ? (
          <>
            {overdue.length ? <SectionTitle>Needs closing ({overdue.length})</SectionTitle> : null}
            {overdue.map(apptCard)}
            <SectionTitle>Upcoming</SectionTitle>
            {upcoming.length ? upcoming.map(apptCard) : <EmptyState icon="calendar" title={appts.loading ? "Loading…" : "No upcoming appointments"} body="Tap + to book a consultation." />}
          </>
        ) : null}

        {/* Consultations history */}
        {tab === "consultations" && !forbidden ? (
          <>
            <View style={styles.row}>
              <StatTile label="Completed" value={history.filter((a) => a.status === "completed").length} tone="green" />
              <StatTile label="No-show" value={history.filter((a) => a.status === "no_show").length} tone="red" />
              <StatTile label="Cancelled" value={history.filter((a) => a.status === "cancelled").length} />
            </View>
            {history.length ? history.map(apptCard) : <EmptyState icon="message-circle" title={appts.loading ? "Loading…" : "No consultations yet"} body="Completed consultations and their notes appear here." />}
          </>
        ) : null}

        {/* Clients */}
        {tab === "clients" && !forbidden ? (
          <>
            <SearchBox value={search} onChange={setSearch} placeholder="Search name, mobile or programme" />
            <ChipRow
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "Active", count: activeClients.length },
                { value: "on_track", label: "On Track" },
                { value: "improving", label: "Improving" },
                { value: "needs_focus", label: "Needs Focus" },
                ...GOAL_OPTIONS,
                { value: "inactive", label: "Inactive" },
              ]}
              testIDPrefix="diet-client-filter"
            />
            {filteredClients.length ? (
              filteredClients.map((c) =>
                clientCard(
                  c,
                  <AppText size={11} color={S.muted}>
                    Now {kg(c.currentWeight)} · Target {kg(c.targetWeight)} · Adherence {c.lastAdherence === null ? "—" : `${c.lastAdherence}%`}
                    {c.nextAppointment ? ` · Next ${when(c.nextAppointment)}` : ""}
                  </AppText>,
                ),
              )
            ) : (
              <EmptyState icon="users" title={clients.loading ? "Loading…" : "No clients here"} body="Tap + to add a client. Members the branch books with you are added automatically." />
            )}
          </>
        ) : null}

        {/* Diet plans */}
        {tab === "plans" && !forbidden ? (
          (plans.data ?? []).length ? (
            (plans.data ?? []).map((p) => (
              <Pressable key={p.id} style={crmStyles.rowCard} onPress={() => (p.clientId ? void openClient(p.clientId) : undefined)} testID={`diet-plan-${p.id}`}>
                <View style={styles.row}>
                  <View style={styles.icon}>
                    <Feather name="file-text" size={17} color={S.green} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppText weight="700" size={14} color={S.text} numberOfLines={1}>
                      {p.title}
                    </AppText>
                    <AppText size={11.5} color={S.muted} numberOfLines={1}>
                      {p.memberName} · {shortDate(istDay(p.createdAt))}
                    </AppText>
                  </View>
                </View>
                <AppText size={12} color={S.text} numberOfLines={4}>
                  {p.content}
                </AppText>
              </Pressable>
            ))
          ) : (
            <EmptyState icon="file-text" title={plans.loading ? "Loading…" : "No diet plans issued yet"} body="Tap + to write a plan. Members see it in their Iconic Fitness app." />
          )
        ) : null}

        {/* Progress tracking */}
        {tab === "progress" && !forbidden ? (
          <>
            {dueCheckIns.length ? <SectionTitle>Check-in due ({dueCheckIns.length}) · none in 14 days</SectionTitle> : null}
            {dueCheckIns.map((c) =>
              clientCard(
                c,
                <View style={styles.row}>
                  <AppText size={11} color={S.muted} style={{ flex: 1 }}>
                    Last check-in: {c.lastCheckIn ? shortDate(c.lastCheckIn) : "never"}
                  </AppText>
                  <PrimaryButton label="Log check-in" small icon="plus" onPress={() => newProgress(c)} testID={`diet-log-${c.id}`} />
                </View>,
              ),
            )}
            <SectionTitle>Recent check-ins</SectionTitle>
            {(progress.data ?? []).length ? (
              (progress.data ?? []).map((p) => (
                <Pressable key={p.id} style={crmStyles.rowCard} onPress={() => (p.clientId ? void openClient(p.clientId) : undefined)}>
                  <View style={styles.row}>
                    <AppText weight="700" size={13.5} color={S.text} style={{ flex: 1 }} numberOfLines={1}>
                      {p.memberName}
                    </AppText>
                    <AppText size={11.5} color={S.muted}>
                      {shortDate(p.recordedOn)}
                    </AppText>
                  </View>
                  <AppText size={12} color={S.text}>
                    {[p.weightKg !== null ? kg(p.weightKg) : null, p.bodyFatPct !== null ? `${p.bodyFatPct}% fat` : null, p.adherencePct !== null ? `${p.adherencePct}% adherence` : null].filter(Boolean).join(" · ")}
                  </AppText>
                  {p.note ? (
                    <AppText size={11.5} color={S.muted} numberOfLines={2}>
                      {p.note}
                    </AppText>
                  ) : null}
                </Pressable>
              ))
            ) : (
              <EmptyState icon="trending-up" title={progress.loading ? "Loading…" : "No check-ins yet"} body="Open a client and log weight, body fat and plan adherence." />
            )}
          </>
        ) : null}

        {/* Goals & targets */}
        {tab === "goals" && !forbidden ? (
          <>
            <View style={styles.row}>
              <StatTile label="On Track" value={activeClients.filter((c) => c.progressStatus === "on_track").length} tone="green" />
              <StatTile label="Improving" value={activeClients.filter((c) => c.progressStatus === "improving").length} tone="amber" />
              <StatTile label="Needs Focus" value={activeClients.filter((c) => c.progressStatus === "needs_focus").length} tone="red" />
              <StatTile label="Achieved" value={activeClients.filter((c) => c.goalAchievedAt).length} />
            </View>
            {activeClients.length ? (
              [...activeClients]
                .sort((a, b) => (goalPct(b) ?? -1) - (goalPct(a) ?? -1))
                .map((c) => {
                  const pct = goalPct(c);
                  return clientCard(
                    c,
                    <View style={{ gap: 4 }}>
                      <AppText size={11} color={S.muted}>
                        Start {kg(c.startWeight)} → Now {kg(c.currentWeight)} → Target {kg(c.targetWeight)}
                      </AppText>
                      <View style={styles.row}>
                        <View style={[styles.track, { flex: 1 }]}>
                          <View style={[styles.fill, { width: `${pct ?? 0}%` }]} />
                        </View>
                        <AppText weight="700" size={11.5} color={S.text}>
                          {pct === null ? "—" : `${pct}%`}
                        </AppText>
                      </View>
                    </View>,
                  );
                })
            ) : (
              <EmptyState icon="target" title="No active clients" body="Add a client with a start and target weight to track their goal." />
            )}
          </>
        ) : null}

        {/* Meal library */}
        {tab === "meals" && !forbidden ? (
          <>
            <ChipRow value={filter} onChange={setFilter} options={[{ value: "all", label: "All" }, ...GOAL_OPTIONS]} testIDPrefix="diet-meal-filter" />
            {(meals.data ?? []).filter((m) => filter === "all" || m.goal === filter).length ? (
              (meals.data ?? [])
                .filter((m) => filter === "all" || m.goal === filter)
                .map((m) => (
                  <Pressable
                    key={m.id}
                    style={crmStyles.rowCard}
                    onPress={() => {
                      setModalError("");
                      setMealForm({ id: String(m.id), name: m.name, goal: m.goal, mealTime: m.mealTime, calories: m.calories === null ? "" : String(m.calories), proteinG: m.proteinG === null ? "" : String(m.proteinG), content: m.content });
                    }}
                    testID={`diet-meal-${m.id}`}
                  >
                    <View style={styles.row}>
                      <View style={styles.icon}>
                        <Feather name="coffee" size={17} color={S.green} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <AppText weight="700" size={14} color={S.text} numberOfLines={1}>
                          {m.name}
                        </AppText>
                        <AppText size={11.5} color={S.muted} numberOfLines={1}>
                          {MEAL_TIME_LABEL[m.mealTime] ?? m.mealTime} · {GOAL_LABEL[m.goal]}
                          {m.calories !== null ? ` · ${m.calories} kcal` : ""}
                          {m.proteinG !== null ? ` · ${m.proteinG} g protein` : ""}
                        </AppText>
                      </View>
                    </View>
                    <AppText size={12} color={S.text} numberOfLines={3}>
                      {m.content}
                    </AppText>
                  </Pressable>
                ))
            ) : (
              <EmptyState icon="book-open" title={meals.loading ? "Loading…" : "Meal library is empty"} body="Tap + to save meals and day plans you reuse. They're shared with your branch's dieticians." />
            )}
          </>
        ) : null}

        {/* Reports */}
        {tab === "reports" && !forbidden ? (
          reports.data ? (
            <>
              {reports.data.months.map((m) => (
                <View key={m.month} style={crmStyles.rowCard}>
                  <AppText weight="700" size={14} color={S.text}>
                    {monthName(m.month)}
                  </AppText>
                  <View style={styles.row}>
                    <StatTile label="New clients" value={m.newClients} />
                    <StatTile label="Consults" value={m.consultations} tone="green" />
                    <StatTile label="Plans" value={m.plansIssued} />
                    <StatTile label="Goals hit" value={m.goalsAchieved} tone="green" />
                  </View>
                  <AppText size={11.5} color={S.muted}>
                    {m.checkIns} check-ins · avg adherence {m.avgAdherence === null ? "—" : `${m.avgAdherence}%`} · {m.noShows} no-shows
                  </AppText>
                </View>
              ))}
              <SectionTitle>Active clients by goal</SectionTitle>
              {reports.data.byGoal.length ? (
                reports.data.byGoal.map((g) => (
                  <View key={g.goal} style={[crmStyles.rowCard, styles.row]}>
                    <Feather name={GOAL_ICON[g.goal]} size={16} color={S.green} />
                    <AppText weight="600" size={13} color={S.text} style={{ flex: 1 }}>
                      {GOAL_LABEL[g.goal]}
                    </AppText>
                    <AppText size={12} color={S.muted}>
                      {g.clients} clients · avg {g.avgChange === null ? "—" : `${g.avgChange > 0 ? "+" : ""}${g.avgChange} kg`}
                    </AppText>
                  </View>
                ))
              ) : (
                <AppText size={12} color={S.muted}>
                  No active clients yet.
                </AppText>
              )}
            </>
          ) : (
            <EmptyState icon="bar-chart-2" title={reports.loading ? "Loading…" : "Reports unavailable"} />
          )
        ) : null}
      </ScrollView>

      {/* Client detail */}
      <FormModal visible={!!detail} title={detail?.client.memberName ?? "Client"} onClose={() => setDetail(null)}>
        {detail ? (
          <>
            <Detail label="Mobile" value={detail.client.mobile} />
            <Detail label="Goal" value={GOAL_LABEL[detail.client.goal]} />
            {detail.client.program ? <Detail label="Programme" value={detail.client.program} /> : null}
            <Detail label="Weight" value={`Start ${kg(detail.client.startWeight)} · Now ${kg(detail.client.currentWeight)} · Target ${kg(detail.client.targetWeight)}`} />
            {detail.client.heightCm ? <Detail label="Height" value={`${detail.client.heightCm} cm`} /> : null}
            <Detail label="Status" value={detail.client.goalAchievedAt ? `Goal achieved ${shortDate(istDay(detail.client.goalAchievedAt))}` : PROGRESS_LABEL[detail.client.progressStatus]} />
            {detail.client.notes ? <Detail label="Notes" value={detail.client.notes} /> : null}
            {!detail.client.isActive ? <Detail label="Client" value="Inactive" /> : null}

            <View style={[styles.row, { flexWrap: "wrap" }]}>
              {detail.client.isActive ? (
                <>
                  <PrimaryButton
                    label="Log check-in"
                    icon="trending-up"
                    small
                    onPress={() => {
                      const c = detail.client;
                      setDetail(null);
                      newProgress(c);
                    }}
                    testID="diet-detail-log"
                  />
                  <PrimaryButton
                    label="Issue diet plan"
                    icon="file-text"
                    small
                    tone="dark"
                    onPress={() => {
                      const id = String(detail.client.id);
                      setDetail(null);
                      newPlan(id);
                    }}
                    testID="diet-detail-plan"
                  />
                  <PrimaryButton
                    label="Book appointment"
                    icon="calendar"
                    small
                    tone="light"
                    onPress={() => {
                      const id = String(detail.client.id);
                      setDetail(null);
                      newAppt(id);
                    }}
                    testID="diet-detail-appt"
                  />
                </>
              ) : null}
              <PrimaryButton
                label="Edit"
                icon="edit-2"
                small
                tone="light"
                onPress={() => {
                  const c = detail.client;
                  setDetail(null);
                  setModalError("");
                  setClientForm({
                    id: String(c.id),
                    memberName: c.memberName,
                    mobile: c.mobile,
                    goal: c.goal,
                    program: c.program,
                    startWeight: c.startWeight === null ? "" : String(c.startWeight),
                    targetWeight: c.targetWeight === null ? "" : String(c.targetWeight),
                    heightCm: c.heightCm === null ? "" : String(c.heightCm),
                    notes: c.notes,
                  });
                }}
              />
            </View>
            {detail.client.isActive ? (
              <>
                <SectionTitle>Goal status</SectionTitle>
                <View style={[styles.row, { flexWrap: "wrap" }]}>
                  {(Object.keys(PROGRESS_LABEL) as ProgressStatus[]).map((s) => (
                    <PrimaryButton
                      key={s}
                      label={PROGRESS_LABEL[s]}
                      small
                      tone={detail.client.progressStatus === s ? "green" : "light"}
                      busy={busy === `patch-${detail.client.id}`}
                      onPress={() => void patchClient(detail.client, { progressStatus: s })}
                    />
                  ))}
                  <PrimaryButton
                    label={detail.client.goalAchievedAt ? "Reopen goal" : "Goal achieved"}
                    icon="award"
                    small
                    tone={detail.client.goalAchievedAt ? "light" : "dark"}
                    onPress={() => void patchClient(detail.client, { goalAchieved: !detail.client.goalAchievedAt })}
                    testID="diet-detail-achieved"
                  />
                </View>
              </>
            ) : null}

            <SectionTitle>Check-ins</SectionTitle>
            {detail.progress.length ? (
              detail.progress.slice(0, 12).map((p) => (
                <Detail
                  key={p.id}
                  label={shortDate(p.recordedOn)}
                  value={[p.weightKg !== null ? kg(p.weightKg) : null, p.bodyFatPct !== null ? `${p.bodyFatPct}% fat` : null, p.adherencePct !== null ? `${p.adherencePct}% adherence` : null, p.note || null].filter(Boolean).join(" · ")}
                />
              ))
            ) : (
              <AppText size={12} color={S.muted}>
                No check-ins yet.
              </AppText>
            )}

            <SectionTitle>Diet plans</SectionTitle>
            {detail.plans.length ? (
              detail.plans.map((p) => (
                <View key={p.id} style={styles.planBox}>
                  <AppText weight="700" size={12.5} color={S.text}>
                    {p.title} · {shortDate(istDay(p.createdAt))}
                  </AppText>
                  <AppText size={12} color={S.text}>
                    {p.content}
                  </AppText>
                </View>
              ))
            ) : (
              <AppText size={12} color={S.muted}>
                No plans issued yet.
              </AppText>
            )}

            <SectionTitle>Appointments</SectionTitle>
            {detail.appointments.length ? (
              [...detail.appointments].reverse().map((a) => (
                <Detail key={`${a.origin}-${a.id}`} label={shortDate(istDay(a.scheduledAt))} value={`${istTime(a.scheduledAt)} · ${APPT_STATUS[a.status].label}${a.outcomeNote ? ` · ${a.outcomeNote}` : ""}`} />
              ))
            ) : (
              <AppText size={12} color={S.muted}>
                No appointments yet.
              </AppText>
            )}

            <PrimaryButton
              label={detail.client.isActive ? "Mark client inactive" : "Reactivate client"}
              tone={detail.client.isActive ? "red" : "green"}
              small
              onPress={async () => {
                if (detail.client.isActive && !(await confirmAsk("Mark inactive?", `${detail.client.memberName} will move to Inactive clients.`, "Mark inactive"))) return;
                void patchClient(detail.client, { isActive: !detail.client.isActive });
              }}
              testID="diet-detail-active"
            />
            {modalError ? <ErrorText>{modalError}</ErrorText> : null}
          </>
        ) : null}
      </FormModal>

      {/* Appointment detail */}
      <FormModal visible={!!appt} title={appt ? appt.memberName : "Appointment"} onClose={() => setAppt(null)}>
        {appt ? (
          <>
            <Detail label="When" value={when(appt.scheduledAt)} />
            <Detail label="Mode" value={MODE_LABEL[appt.mode]} />
            <Detail label="Status" value={APPT_STATUS[appt.status].label} />
            <Detail label="Programme" value={appt.program || GOAL_LABEL[appt.goal]} />
            <Detail label="Mobile" value={appt.mobile} />
            {appt.origin === "assigned" ? <Detail label="Booked by" value="Branch desk (new member service)" /> : null}
            {appt.notes ? <Detail label="Notes" value={appt.notes} /> : null}
            {appt.outcomeNote ? <Detail label="Consultation" value={appt.outcomeNote} /> : null}
            {appt.cancelReason ? <Detail label="Cancel reason" value={appt.cancelReason} /> : null}
            {appt.status === "scheduled" || appt.status === "confirmed" ? (
              <>
                <Field
                  label={appt.origin === "desk" ? "Consultation note (or cancel reason)" : "Consultation note"}
                  value={apptNote}
                  onChange={setApptNote}
                  multiline
                  maxLength={2000}
                  placeholder="Advice given, diet changes, next steps"
                  testID="diet-appt-note"
                />
                <View style={[styles.row, { flexWrap: "wrap" }]}>
                  {appt.status === "scheduled" ? <PrimaryButton label="Confirm" icon="check" small busy={busy === "appt-confirm"} onPress={() => void actOnAppt(appt, "confirm")} testID="diet-appt-confirm" /> : null}
                  <PrimaryButton label="Complete" icon="check-circle" small tone="dark" busy={busy === "appt-complete"} onPress={() => void actOnAppt(appt, "complete")} testID="diet-appt-complete" />
                  {appt.origin === "desk" ? (
                    <>
                      <PrimaryButton label="No-show" small tone="light" busy={busy === "appt-no_show"} onPress={() => void actOnAppt(appt, "no_show")} testID="diet-appt-noshow" />
                      <PrimaryButton label="Cancel" small tone="red" busy={busy === "appt-cancel"} onPress={() => void actOnAppt(appt, "cancel")} testID="diet-appt-cancel" />
                    </>
                  ) : (
                    <AppText size={11.5} color={S.muted}>
                      Ask the branch desk to reschedule or cancel this one.
                    </AppText>
                  )}
                </View>
              </>
            ) : null}
            {appt.clientId ? (
              <PrimaryButton
                label="Open client"
                icon="user"
                small
                tone="light"
                onPress={() => {
                  const id = appt.clientId!;
                  setAppt(null);
                  void openClient(id);
                }}
              />
            ) : null}
            {modalError ? <ErrorText>{modalError}</ErrorText> : null}
          </>
        ) : null}
      </FormModal>

      {/* Add / edit client */}
      <FormModal
        visible={!!clientForm}
        title={clientForm?.id ? "Edit client" : "Add client"}
        onClose={() => setClientForm(null)}
        footer={<PrimaryButton label="Save client" icon="check" busy={busy === "client"} onPress={() => void saveClient()} testID="diet-client-save" />}
      >
        {clientForm ? (
          <>
            {!clientForm.id ? (
              <>
                <Field label="Find a branch member" value={memberQuery} onChange={setMemberQuery} placeholder="Name or mobile" hint="Or type the details below." testID="diet-member-search" />
                {memberHits.map((m) => (
                  <Pressable
                    key={m.mobile}
                    style={[crmStyles.rowCard, styles.row]}
                    onPress={() => {
                      setClientForm({ ...clientForm, memberName: m.name, mobile: m.mobile });
                      setMemberQuery("");
                    }}
                  >
                    <Feather name="user" size={15} color={S.green} />
                    <AppText weight="600" size={13} color={S.text} style={{ flex: 1 }} numberOfLines={1}>
                      {m.name}
                    </AppText>
                    <AppText size={11.5} color={S.muted}>
                      {m.mobile} · {m.status}
                    </AppText>
                  </Pressable>
                ))}
              </>
            ) : null}
            <Field label="Member name" required value={clientForm.memberName} onChange={(v) => setClientForm({ ...clientForm, memberName: v })} maxLength={120} testID="diet-client-name" />
            <Field
              label="Mobile"
              required
              value={clientForm.mobile}
              onChange={(v) => setClientForm({ ...clientForm, mobile: v.replace(/[^\d+ ]/g, "") })}
              keyboardType="phone-pad"
              maxLength={16}
              editable={!clientForm.id}
              testID="diet-client-mobile"
            />
            <SelectField label="Goal" required value={clientForm.goal} options={GOAL_OPTIONS} onChange={(v) => setClientForm({ ...clientForm, goal: v })} testID="diet-client-goal" />
            <Field label="Programme" value={clientForm.program} onChange={(v) => setClientForm({ ...clientForm, program: v })} maxLength={120} placeholder="e.g. PCOS Nutrition Plan" />
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Field label="Start weight (kg)" value={clientForm.startWeight} onChange={(v) => setClientForm({ ...clientForm, startWeight: v.replace(/[^\d.]/g, "") })} keyboardType="decimal-pad" maxLength={6} />
              </View>
              <View style={{ flex: 1 }}>
                <Field label="Target weight (kg)" value={clientForm.targetWeight} onChange={(v) => setClientForm({ ...clientForm, targetWeight: v.replace(/[^\d.]/g, "") })} keyboardType="decimal-pad" maxLength={6} />
              </View>
            </View>
            <Field label="Height (cm)" value={clientForm.heightCm} onChange={(v) => setClientForm({ ...clientForm, heightCm: v.replace(/[^\d.]/g, "") })} keyboardType="decimal-pad" maxLength={5} />
            <Field label="Notes (allergies, conditions, preferences)" value={clientForm.notes} onChange={(v) => setClientForm({ ...clientForm, notes: v })} multiline maxLength={2000} />
            {modalError ? <ErrorText>{modalError}</ErrorText> : null}
          </>
        ) : null}
      </FormModal>

      {/* Progress check-in */}
      <FormModal
        visible={!!progressForm}
        title={progressForm ? `Check-in · ${progressForm.clientName}` : "Check-in"}
        onClose={() => setProgressForm(null)}
        footer={<PrimaryButton label="Save check-in" icon="check" busy={busy === "progress"} onPress={() => void saveProgress()} testID="diet-progress-save" />}
      >
        {progressForm ? (
          <>
            <Field label="Date" value={progressForm.recordedOn} onChange={(v) => setProgressForm({ ...progressForm, recordedOn: v })} maxLength={10} hint="YYYY-MM-DD" />
            <Field label="Weight (kg)" value={progressForm.weightKg} onChange={(v) => setProgressForm({ ...progressForm, weightKg: v.replace(/[^\d.]/g, "") })} keyboardType="decimal-pad" maxLength={6} testID="diet-progress-weight" />
            <Field label="Body fat (%)" value={progressForm.bodyFatPct} onChange={(v) => setProgressForm({ ...progressForm, bodyFatPct: v.replace(/[^\d.]/g, "") })} keyboardType="decimal-pad" maxLength={5} />
            <Field
              label="Plan adherence (%)"
              value={progressForm.adherencePct}
              onChange={(v) => setProgressForm({ ...progressForm, adherencePct: v.replace(/\D/g, "") })}
              keyboardType="number-pad"
              maxLength={3}
              hint="How closely the client followed the plan since the last check-in (0–100)."
              testID="diet-progress-adherence"
            />
            <Field label="Note" value={progressForm.note} onChange={(v) => setProgressForm({ ...progressForm, note: v })} multiline maxLength={1000} />
            {modalError ? <ErrorText>{modalError}</ErrorText> : null}
          </>
        ) : null}
      </FormModal>

      {/* Book appointment */}
      <FormModal
        visible={!!apptForm}
        title="Book consultation"
        onClose={() => setApptForm(null)}
        footer={<PrimaryButton label="Book" icon="calendar" busy={busy === "appt"} onPress={() => void saveAppointment()} testID="diet-appt-save" />}
      >
        {apptForm ? (
          <>
            <SelectField label="Client" required value={apptForm.clientId} options={clientOptions} onChange={(v) => setApptForm({ ...apptForm, clientId: v })} testID="diet-appt-client" />
            {!clientOptions.length ? (
              <AppText size={12} color={S.muted}>
                Add a client first (My Clients → +).
              </AppText>
            ) : null}
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Field label="Date" required value={apptForm.date} onChange={(v) => setApptForm({ ...apptForm, date: v })} maxLength={10} hint="YYYY-MM-DD" testID="diet-appt-date" />
              </View>
              <View style={{ flex: 1 }}>
                <Field label="Time" required value={apptForm.time} onChange={(v) => setApptForm({ ...apptForm, time: v })} maxLength={5} hint="24h, e.g. 16:30" testID="diet-appt-time" />
              </View>
            </View>
            <SelectField
              label="Mode"
              value={apptForm.mode}
              options={(Object.keys(MODE_LABEL) as DietAppointment["mode"][]).map((m) => ({ value: m, label: MODE_LABEL[m] }))}
              onChange={(v) => setApptForm({ ...apptForm, mode: v })}
            />
            <Field label="Notes" value={apptForm.notes} onChange={(v) => setApptForm({ ...apptForm, notes: v })} multiline maxLength={1000} />
            {modalError ? <ErrorText>{modalError}</ErrorText> : null}
          </>
        ) : null}
      </FormModal>

      {/* Issue diet plan */}
      <FormModal
        visible={!!planForm}
        title="Issue diet plan"
        onClose={() => setPlanForm(null)}
        footer={<PrimaryButton label="Send to member" icon="send" busy={busy === "plan"} onPress={() => void savePlan()} testID="diet-plan-save" />}
      >
        {planForm ? (
          <>
            <SelectField label="Client" required value={planForm.clientId} options={clientOptions} onChange={(v) => setPlanForm({ ...planForm, clientId: v })} testID="diet-plan-client" />
            <Field label="Title" required value={planForm.title} onChange={(v) => setPlanForm({ ...planForm, title: v })} maxLength={160} placeholder="e.g. Week 1 – fat loss plan" testID="diet-plan-title" />
            {(meals.data ?? []).length ? (
              <SelectField
                label="Add from meal library"
                value=""
                placeholder="Pick a meal to insert"
                options={(meals.data ?? []).map((m) => ({ value: String(m.id), label: `${MEAL_TIME_LABEL[m.mealTime] ?? m.mealTime} · ${m.name}` }))}
                onChange={(v) => {
                  const m = (meals.data ?? []).find((x) => String(x.id) === v);
                  if (!m) return;
                  const block = `${MEAL_TIME_LABEL[m.mealTime] ?? m.mealTime} – ${m.name}${m.calories !== null ? ` (${m.calories} kcal)` : ""}\n${m.content}`;
                  setPlanForm({ ...planForm, content: planForm.content ? `${planForm.content}\n\n${block}` : block });
                }}
              />
            ) : null}
            <Field label="Plan" required value={planForm.content} onChange={(v) => setPlanForm({ ...planForm, content: v })} multiline maxLength={8000} placeholder="Meals, timings, portions, water, supplements" testID="diet-plan-content" />
            <AppText size={11.5} color={S.muted}>
              The member sees this plan in their Iconic Fitness app.
            </AppText>
            {modalError ? <ErrorText>{modalError}</ErrorText> : null}
          </>
        ) : null}
      </FormModal>

      {/* Meal library item */}
      <FormModal
        visible={!!mealForm}
        title={mealForm?.id ? "Edit meal" : "Add to meal library"}
        onClose={() => setMealForm(null)}
        footer={<PrimaryButton label="Save meal" icon="check" busy={busy === "meal"} onPress={() => void saveMeal()} testID="diet-meal-save" />}
      >
        {mealForm ? (
          <>
            <Field label="Name" required value={mealForm.name} onChange={(v) => setMealForm({ ...mealForm, name: v })} maxLength={120} placeholder="e.g. High-protein oats bowl" testID="diet-meal-name" />
            <SelectField label="Goal" value={mealForm.goal} options={GOAL_OPTIONS} onChange={(v) => setMealForm({ ...mealForm, goal: v })} />
            <SelectField label="Meal time" value={mealForm.mealTime} options={Object.entries(MEAL_TIME_LABEL).map(([value, label]) => ({ value, label }))} onChange={(v) => setMealForm({ ...mealForm, mealTime: v })} />
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Field label="Calories (kcal)" value={mealForm.calories} onChange={(v) => setMealForm({ ...mealForm, calories: v.replace(/\D/g, "") })} keyboardType="number-pad" maxLength={5} />
              </View>
              <View style={{ flex: 1 }}>
                <Field label="Protein (g)" value={mealForm.proteinG} onChange={(v) => setMealForm({ ...mealForm, proteinG: v.replace(/\D/g, "") })} keyboardType="number-pad" maxLength={4} />
              </View>
            </View>
            <Field label="Ingredients / portions" required value={mealForm.content} onChange={(v) => setMealForm({ ...mealForm, content: v })} multiline maxLength={4000} testID="diet-meal-content" />
            {mealForm.id && (meals.data ?? []).find((m) => String(m.id) === mealForm.id)?.staffId === me?.id ? (
              <PrimaryButton label="Delete meal" tone="red" small busy={busy === "meal-del"} onPress={() => void deleteMeal((meals.data ?? []).find((m) => String(m.id) === mealForm.id)!)} />
            ) : null}
            {modalError ? <ErrorText>{modalError}</ErrorText> : null}
          </>
        ) : null}
      </FormModal>
    </CrmScreen>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <AppText size={12} color={S.muted} style={{ width: 96 }}>
        {label}
      </AppText>
      <AppText weight="600" size={12.5} color={S.text} style={{ flex: 1 }}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  icon: { width: 36, height: 36, borderRadius: 10, backgroundColor: S.greenSoft, alignItems: "center", justifyContent: "center" },
  track: { height: 6, borderRadius: 3, backgroundColor: "#EEEEF0", overflow: "hidden" },
  fill: { height: 6, borderRadius: 3, backgroundColor: S.green },
  planBox: { backgroundColor: S.bg, borderRadius: 10, padding: 10, gap: 4 },
});
