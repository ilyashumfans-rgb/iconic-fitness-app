import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { StaffGtOnboarding } from "@/components/StaffGtOnboarding";
import {
  ChipRow,
  confirmAsk,
  CrmScreen,
  crmStyles,
  EmptyState,
  ErrorText,
  PrimaryButton,
  SectionTitle,
} from "@/components/staff-crm/ui";
import type { GtOverview } from "@/components/staff-dashboard/gt";
import {
  istToday,
  S,
  useStaffJson,
  type FeatherName,
} from "@/components/staff-dashboard/shared";
import { StatusChip, useStaffMe } from "@/components/staff-dashboard/studio";
import { errorOf, type TeamTask } from "@/components/staff-dashboard/fm";
import { TeamTaskCard } from "@/components/staff-dashboard/TeamTaskCard";
import { Field, FormModal } from "@/components/staff-crm/ui";
import { staffFetch } from "@/lib/staffSession";

type Service =
  | "bca"
  | "assessment"
  | "gt"
  | "pt"
  | "dietician"
  | "physio"
  | "gx";
type Appointment = {
  id: number;
  service: Service;
  memberName: string;
  mobile: string;
  className: string | null;
  scheduledAt: string;
  notes: string | null;
  status: "pending" | "confirmed" | "completed" | "cancelled";
};

const SERVICE: Record<Service, string> = {
  bca: "BCA / Body Analysis",
  assessment: "Fitness Assessment",
  gt: "General Trainer session",
  pt: "Personal Trainer",
  dietician: "Dietician",
  physio: "Physiotherapist",
  gx: "GX class",
};

type Filter = "open" | "completed" | "all";

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

export default function StaffMyTasksScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ service?: string }>();
  const service =
    params.service && params.service in SERVICE
      ? (params.service as Service)
      : null;
  const { me } = useStaffMe();
  const isGt = me?.staffCategory === "general_trainer";
  const list = useStaffJson<Appointment[]>("/staff/my-appointments");
  const gt = useStaffJson<GtOverview>(
    isGt && !service ? "/staff/gt/overview" : null,
  );
  const teamTasks = useStaffJson<{ today: string; rows: TeamTask[] }>(
    service ? null : "/staff/team-tasks/mine",
  );
  const [submitting, setSubmitting] = useState<TeamTask | null>(null);
  const [submitNote, setSubmitNote] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [filter, setFilter] = useState<Filter>("open");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");

  const all = (list.data ?? []).filter(
    (r) => !service || r.service === service,
  );
  const open = all.filter(
    (r) => r.status === "pending" || r.status === "confirmed",
  );
  const shown =
    filter === "open"
      ? open
      : filter === "completed"
        ? all.filter((r) => r.status === "completed")
        : all;
  const today = istToday();
  const todayOpen = open.filter(
    (r) => istToday(new Date(r.scheduledAt)) <= today,
  );
  const perms = me?.permissions ?? [];
  const showGtOnboarding =
    !service &&
    ["crm.billing", "clients.manage", "journey.manage", "lead.manage"].some(
      (p) => perms.includes(p),
    );

  const act = async (row: Appointment, action: "confirm" | "complete") => {
    if (
      action === "complete" &&
      !(await confirmAsk(
        "Mark as completed?",
        `${SERVICE[row.service]} with ${row.memberName}`,
        "Complete",
      ))
    )
      return;
    setError("");
    setBusyId(row.id);
    try {
      const res = await staffFetch(`/staff/my-appointments/${row.id}/action`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? "Could not update this task.");
      }
      await list.reload();
      void gt.reload();
    } catch {
      setError("Network problem — please try again.");
    } finally {
      setBusyId(null);
    }
  };

  const teamAct = async (task: TeamTask, action: "start" | "submit", note = "") => {
    setBusyId(-task.id);
    try {
      const res = await staffFetch(`/staff/team-tasks/${task.id}/${action}`, {
        method: "POST",
        body: action === "submit" ? JSON.stringify({ note }) : undefined,
      });
      if (!res.ok) {
        const msg = await errorOf(res, "Could not update this task.");
        if (action === "submit") setSubmitError(msg);
        else setError(msg);
        return false;
      }
      void teamTasks.reload();
      return true;
    } catch {
      setError("Network problem — please try again.");
      return false;
    } finally {
      setBusyId(null);
    }
  };
  const managerTasks = (teamTasks.data?.rows ?? []).filter(
    (t) => t.status !== "approved" || filter !== "open",
  );

  const g = gt.data;
  const shortcuts: {
    key: string;
    icon: FeatherName;
    label: string;
    count: number;
    href: Href;
  }[] = g
    ? [
        {
          key: "reviews",
          icon: "star",
          label: "Review tasks",
          count: g.openReviewTasks + g.reviews.untaken,
          href: "/staff-gt-reviews",
        },
        {
          key: "followups",
          icon: "phone-call",
          label: "Follow-ups due",
          count: g.followUpsDue,
          href: "/staff-gt-followups",
        },
        {
          key: "floor",
          icon: "tool",
          label: g.floorCheck.done ? "Floor check done" : "Floor check today",
          count: g.floorCheck.done ? 0 : 1,
          href: "/staff-gt-floor",
        },
      ]
    : [];

  return (
    <CrmScreen
      title={service ? SERVICE[service] : "My Tasks"}
      subtitle={`${open.length} open · ${todayOpen.length} due today`}
    >
      <ScrollView contentContainerStyle={crmStyles.list}>
        {shortcuts.length ? (
          <View style={styles.shortcuts}>
            {shortcuts.map((s) => (
              <Pressable
                key={s.key}
                onPress={() => router.push(s.href)}
                style={styles.shortcut}
                testID={`task-shortcut-${s.key}`}
              >
                <View style={styles.shortcutIcon}>
                  <Feather name={s.icon} size={17} color={S.green} />
                </View>
                <AppText
                  weight="700"
                  size={18}
                  color={s.count ? S.greenDeep : S.muted}
                >
                  {s.count}
                </AppText>
                <AppText
                  size={11}
                  color={S.text}
                  style={{ textAlign: "center" }}
                  numberOfLines={2}
                >
                  {s.label}
                </AppText>
              </Pressable>
            ))}
          </View>
        ) : null}

        {managerTasks.length ? (
          <>
            <SectionTitle>Assigned by your manager</SectionTitle>
            {managerTasks.map((t) => (
              <TeamTaskCard
                key={`team-${t.id}`}
                task={t}
                today={teamTasks.data?.today ?? istToday()}
                viewer="assignee"
                actions={
                  t.status === "assigned" || t.status === "rework" ? (
                    <>
                      <PrimaryButton label="Start" icon="play" small tone="light" busy={busyId === -t.id} onPress={() => void teamAct(t, "start")} testID={`team-task-start-${t.id}`} />
                      <PrimaryButton label="Mark done" icon="check" small onPress={() => { setSubmitNote(""); setSubmitError(""); setSubmitting(t); }} testID={`team-task-submit-${t.id}`} />
                    </>
                  ) : t.status === "in_progress" ? (
                    <PrimaryButton label="Mark done" icon="check" small onPress={() => { setSubmitNote(""); setSubmitError(""); setSubmitting(t); }} testID={`team-task-submit-${t.id}`} />
                  ) : null
                }
              />
            ))}
          </>
        ) : null}

        <SectionTitle>
          {service ? "Appointments" : "Member appointments"}
        </SectionTitle>
        <ChipRow<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: "open", label: "To do", count: open.length },
            { value: "completed", label: "Completed" },
            { value: "all", label: "All" },
          ]}
          testIDPrefix="tasks-filter"
        />
        {error ? <ErrorText>{error}</ErrorText> : null}
        {list.error ? <ErrorText>{list.error}</ErrorText> : null}
        {!list.loading && shown.length === 0 ? (
          <EmptyState
            icon="clipboard"
            title={
              filter === "open" ? "Nothing assigned right now" : "No tasks here"
            }
            body={
              service
                ? `${SERVICE[service]} appointments assigned to you show up here.`
                : "New member appointments assigned to you show up here."
            }
          />
        ) : null}
        {shown.map((r) => {
          const step =
            r.status === "pending"
              ? 0
              : r.status === "confirmed"
                ? 2
                : r.status === "completed"
                  ? 3
                  : -1;
          return (
            <View key={r.id} style={crmStyles.rowCard}>
              <View style={styles.head}>
                <View style={{ flex: 1 }}>
                  <AppText weight="700" size={14.5} color={S.text}>
                    {r.memberName}
                  </AppText>
                  <AppText size={12} color={S.muted}>
                    {r.service === "gx" && r.className
                      ? r.className
                      : SERVICE[r.service]}{" "}
                    · {when(r.scheduledAt)}
                  </AppText>
                </View>
                <StatusChip
                  label={
                    r.status === "pending"
                      ? "New"
                      : r.status === "confirmed"
                        ? "In progress"
                        : r.status === "completed"
                          ? "Completed"
                          : "Cancelled"
                  }
                  tone={
                    r.status === "pending"
                      ? "orange"
                      : r.status === "confirmed"
                        ? "blue"
                        : r.status === "completed"
                          ? "green"
                          : "grey"
                  }
                />
              </View>
              {step >= 0 ? (
                <View style={styles.steps}>
                  {["Approve", "Start", "Complete"].map((l, i) => (
                    <View key={l} style={styles.step}>
                      <View
                        style={[
                          styles.stepDot,
                          i < step && {
                            backgroundColor: S.green,
                            borderColor: S.green,
                          },
                        ]}
                      >
                        {i < step ? (
                          <Feather name="check" size={10} color="#FFFFFF" />
                        ) : null}
                      </View>
                      <AppText size={11} color={i < step ? S.text : S.muted}>
                        {l}
                      </AppText>
                    </View>
                  ))}
                </View>
              ) : null}
              {r.notes ? (
                <AppText size={12.5} color={S.text}>
                  {r.notes}
                </AppText>
              ) : null}
              {r.status === "pending" || r.status === "confirmed" ? (
                <View style={styles.actions}>
                  {r.mobile ? (
                    <Pressable
                      onPress={() => void Linking.openURL(`tel:${r.mobile}`)}
                      style={styles.callBtn}
                      testID={`task-call-${r.id}`}
                    >
                      <Feather name="phone" size={14} color={S.greenDeep} />
                    </Pressable>
                  ) : null}
                  <View style={{ flex: 1 }}>
                    {r.status === "pending" ? (
                      <PrimaryButton
                        label="Approve & start"
                        icon="play"
                        small
                        onPress={() => act(r, "confirm")}
                        busy={busyId === r.id}
                        testID={`task-approve-${r.id}`}
                      />
                    ) : (
                      <PrimaryButton
                        label="Mark completed"
                        icon="check-circle"
                        small
                        tone="dark"
                        onPress={() => act(r, "complete")}
                        busy={busyId === r.id}
                        testID={`task-complete-${r.id}`}
                      />
                    )}
                  </View>
                </View>
              ) : null}
            </View>
          );
        })}

        {me && showGtOnboarding ? (
          <>
            <SectionTitle>GT onboarding</SectionTitle>
            <StaffGtOnboarding staffId={me.id} />
          </>
        ) : null}
        {!service && perms.includes("pt.manage") ? (
          <PrimaryButton
            label="Open PT requests"
            icon="inbox"
            tone="light"
            onPress={() => router.push("/staff-pt/requests")}
          />
        ) : null}
      </ScrollView>
      <FormModal
        visible={!!submitting}
        title="Mark task done"
        onClose={() => setSubmitting(null)}
        footer={
          <PrimaryButton
            label="Send for approval"
            icon="send"
            busy={!!submitting && busyId === -submitting.id}
            onPress={async () => {
              if (!submitting) return;
              setSubmitError("");
              if (submitNote.trim().length < 3) return setSubmitError("Write what you did.");
              if (await teamAct(submitting, "submit", submitNote.trim())) setSubmitting(null);
            }}
            testID="button-submit-team-task"
          />
        }
      >
        <AppText weight="700" size={14} color={S.text}>
          {submitting?.title}
        </AppText>
        <Field label="What did you do?" required value={submitNote} onChange={setSubmitNote} multiline maxLength={1000} testID="input-team-task-note" />
        {submitError ? <ErrorText>{submitError}</ErrorText> : null}
      </FormModal>
    </CrmScreen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  shortcuts: { flexDirection: "row", gap: 10 },
  shortcut: {
    flex: 1,
    alignItems: "center",
    gap: 3,
    backgroundColor: S.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: S.border,
    paddingVertical: 10,
    paddingHorizontal: 4,
  },
  shortcutIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: S.greenSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  steps: { flexDirection: "row", gap: 14 },
  step: { flexDirection: "row", alignItems: "center", gap: 5 },
  stepDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: S.border,
    alignItems: "center",
    justifyContent: "center",
  },
  actions: { flexDirection: "row", alignItems: "center", gap: 10 },
  callBtn: {
    width: 40,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#FDD7B5",
    backgroundColor: S.greenSoft,
    alignItems: "center",
    justifyContent: "center",
  },
});
