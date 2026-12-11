import { Feather } from "@expo/vector-icons";
import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { crmStyles } from "@/components/staff-crm/ui";

import { categoryShort, shortDate, TASK_STATUS, type TeamTask } from "./fm";
import { S } from "./shared";
import { StatusChip } from "./studio";

/** One team task row. `viewer` decides whose name is shown (assignee for FM, assigner for staff). */
export function TeamTaskCard({
  task,
  today,
  viewer,
  actions,
}: {
  task: TeamTask;
  today: string;
  viewer: "manager" | "assignee";
  actions?: React.ReactNode;
}) {
  const st = TASK_STATUS[task.status];
  const open = ["assigned", "in_progress", "rework"].includes(task.status);
  const overdue = open && !!task.dueDate && task.dueDate < today;
  return (
    <View style={crmStyles.rowCard} testID={`team-task-${task.id}`}>
      <View style={styles.head}>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText weight="700" size={14} color={S.text}>
            {task.title}
          </AppText>
          <AppText size={11.5} color={S.muted}>
            {viewer === "manager"
              ? `${task.assigneeName ?? "Staff"} · ${categoryShort(task.assigneeCategory)}`
              : `From ${task.createdByName ?? "your manager"}`}
            {task.dueDate ? ` · due ${shortDate(task.dueDate)}` : ""}
          </AppText>
        </View>
        <StatusChip label={overdue ? "Overdue" : st.label} tone={overdue ? "red" : st.tone} />
      </View>
      {task.priority === "high" ? (
        <View style={styles.inline}>
          <Feather name="alert-triangle" size={12} color={S.red} />
          <AppText weight="700" size={11.5} color={S.red}>
            High priority
          </AppText>
        </View>
      ) : null}
      {task.description ? (
        <AppText size={13} color={S.text}>
          {task.description}
        </AppText>
      ) : null}
      {task.submitNote ? (
        <View style={styles.note}>
          <Feather name="check-circle" size={13} color={S.success} />
          <AppText size={12} color={S.text} style={{ flex: 1 }}>
            {viewer === "manager" ? "Done note" : "Your note"}: {task.submitNote}
          </AppText>
        </View>
      ) : null}
      {task.reviewNote ? (
        <View style={styles.note}>
          <Feather name="message-square" size={13} color={task.status === "rework" ? S.red : S.muted} />
          <AppText size={12} color={S.text} style={{ flex: 1 }}>
            Review: {task.reviewNote}
          </AppText>
        </View>
      ) : null}
      {actions ? <View style={styles.actions}>{actions}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  inline: { flexDirection: "row", alignItems: "center", gap: 5 },
  note: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
    backgroundColor: S.bg,
    borderRadius: 10,
    padding: 8,
  },
  actions: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
});
