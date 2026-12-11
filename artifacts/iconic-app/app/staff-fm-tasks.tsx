import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";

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
  SelectField,
  StatTile,
} from "@/components/staff-crm/ui";
import { categoryShort, errorOf, type TeamTask } from "@/components/staff-dashboard/fm";
import { istToday, useStaffJson } from "@/components/staff-dashboard/shared";
import { TeamTaskCard } from "@/components/staff-dashboard/TeamTaskCard";
import { staffFetch } from "@/lib/staffSession";

type Filter = "approval" | "open" | "done" | "all";
type Assignee = { id: number; name: string; category: string | null };

const EMPTY = { assignee: "", title: "", description: "", priority: "normal", dueDate: "" };

/** Fitness Manager team tasks: assign, follow progress, approve or send back. */
export default function StaffFmTasksScreen() {
  const list = useStaffJson<{ today: string; rows: TeamTask[]; assignees: Assignee[] }>("/staff/fm/tasks");
  const [filter, setFilter] = useState<Filter>("approval");
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [reviewing, setReviewing] = useState<TeamTask | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [reviewError, setReviewError] = useState("");

  const rows = list.data?.rows ?? [];
  const today = list.data?.today ?? istToday();
  const approval = rows.filter((r) => r.status === "submitted");
  const open = rows.filter((r) => ["assigned", "in_progress", "rework"].includes(r.status));
  const done = rows.filter((r) => r.status === "approved");
  const overdue = open.filter((r) => r.dueDate && r.dueDate < today);
  const shown = filter === "approval" ? approval : filter === "open" ? open : filter === "done" ? done : rows;

  const create = async () => {
    setFormError("");
    if (!form.assignee) return setFormError("Choose who should do this task.");
    if (form.title.trim().length < 3) return setFormError("Give the task a short title.");
    if (form.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(form.dueDate)) return setFormError("Use the date format YYYY-MM-DD.");
    setSaving(true);
    try {
      const res = await staffFetch("/staff/fm/tasks", {
        method: "POST",
        body: JSON.stringify({
          assigneeStaffId: Number(form.assignee),
          title: form.title.trim(),
          description: form.description.trim(),
          priority: form.priority,
          dueDate: form.dueDate || null,
        }),
      });
      if (!res.ok) return setFormError(await errorOf(res, "Could not assign the task."));
      setCreating(false);
      setForm(EMPTY);
      setFilter("open");
      void list.reload();
    } catch {
      setFormError("Network problem — please try again.");
    } finally {
      setSaving(false);
    }
  };

  const review = async (task: TeamTask, decision: "approved" | "rework", note = "") => {
    setBusyId(task.id);
    try {
      const res = await staffFetch(`/staff/fm/tasks/${task.id}/review`, {
        method: "POST",
        body: JSON.stringify({ decision, note }),
      });
      if (!res.ok) {
        const msg = await errorOf(res, "Could not review the task.");
        if (decision === "rework") setReviewError(msg);
        else setError(msg);
        return false;
      }
      void list.reload();
      return true;
    } catch {
      setError("Network problem — please try again.");
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const cancel = async (task: TeamTask) => {
    if (!(await confirmAsk("Cancel this task?", task.title, "Cancel task"))) return;
    setBusyId(task.id);
    try {
      const res = await staffFetch(`/staff/fm/tasks/${task.id}/cancel`, { method: "POST" });
      if (!res.ok) setError(await errorOf(res, "Could not cancel the task."));
      void list.reload();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <CrmScreen
      title="Team Tasks"
      subtitle={`${approval.length} to approve · ${open.length} open`}
      right={<PrimaryButton label="Assign" icon="plus" small onPress={() => { setForm(EMPTY); setFormError(""); setCreating(true); }} testID="button-assign-task" />}
    >
      <ScrollView contentContainerStyle={crmStyles.list}>
        <View style={styles.stats}>
          <StatTile label="To approve" value={approval.length} tone={approval.length ? "amber" : undefined} />
          <StatTile label="Open" value={open.length} />
          <StatTile label="Overdue" value={overdue.length} tone={overdue.length ? "red" : undefined} />
          <StatTile label="Approved" value={done.length} tone="green" />
        </View>
        <ChipRow<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: "approval", label: "To approve", count: approval.length },
            { value: "open", label: "Open", count: open.length },
            { value: "done", label: "Approved" },
            { value: "all", label: "All" },
          ]}
          testIDPrefix="fm-tasks-filter"
        />
        {error ? <ErrorText>{error}</ErrorText> : null}
        {list.error ? <ErrorText>{list.error}</ErrorText> : null}
        {!list.loading && shown.length === 0 ? (
          <EmptyState
            icon="clipboard"
            title={filter === "approval" ? "Nothing waiting for approval" : "No tasks here"}
            body="Tap Assign to give a task to someone in your branch team."
          />
        ) : null}
        {shown.map((t) => (
          <TeamTaskCard
            key={t.id}
            task={t}
            today={today}
            viewer="manager"
            actions={
              t.status === "submitted" ? (
                <>
                  <PrimaryButton label="Approve" icon="check" small busy={busyId === t.id} onPress={() => void review(t, "approved")} testID={`task-approve-${t.id}`} />
                  <PrimaryButton label="Send back" icon="corner-up-left" small tone="red" onPress={() => { setReviewNote(""); setReviewError(""); setReviewing(t); }} testID={`task-rework-${t.id}`} />
                </>
              ) : ["assigned", "in_progress", "rework"].includes(t.status) ? (
                <PrimaryButton label="Cancel task" icon="x" small tone="light" busy={busyId === t.id} onPress={() => void cancel(t)} testID={`task-cancel-${t.id}`} />
              ) : null
            }
          />
        ))}
      </ScrollView>

      <FormModal
        visible={creating}
        title="Assign a task"
        onClose={() => setCreating(false)}
        footer={<PrimaryButton label="Assign task" icon="send" onPress={() => void create()} busy={saving} testID="button-save-task" />}
      >
        <SelectField
          label="Assign to"
          required
          value={form.assignee}
          onChange={(v) => setForm((f) => ({ ...f, assignee: v }))}
          placeholder="Choose a team member"
          options={(list.data?.assignees ?? []).map((a) => ({ value: String(a.id), label: `${a.name} · ${categoryShort(a.category)}` }))}
          testID="select-assignee"
        />
        <Field label="Task" required value={form.title} onChange={(v) => setForm((f) => ({ ...f, title: v }))} placeholder="e.g. Update workout plans for new members" maxLength={160} testID="input-task-title" />
        <Field label="Details" value={form.description} onChange={(v) => setForm((f) => ({ ...f, description: v }))} placeholder="What exactly should be done?" multiline maxLength={2000} testID="input-task-details" />
        <SelectField
          label="Priority"
          value={form.priority}
          onChange={(v) => setForm((f) => ({ ...f, priority: v }))}
          options={[{ value: "low", label: "Low" }, { value: "normal", label: "Normal" }, { value: "high", label: "High" }]}
          testID="select-priority"
        />
        <Field label="Due date" value={form.dueDate} onChange={(v) => setForm((f) => ({ ...f, dueDate: v }))} placeholder={`YYYY-MM-DD (e.g. ${today})`} maxLength={10} hint="Optional" testID="input-task-due" />
        {formError ? <ErrorText>{formError}</ErrorText> : null}
      </FormModal>

      <FormModal
        visible={!!reviewing}
        title="Send task back"
        onClose={() => setReviewing(null)}
        footer={
          <PrimaryButton
            label="Send back"
            icon="corner-up-left"
            busy={!!reviewing && busyId === reviewing.id}
            onPress={async () => {
              if (!reviewing) return;
              setReviewError("");
              if (reviewNote.trim().length < 3) return setReviewError("Say what needs to be redone.");
              if (await review(reviewing, "rework", reviewNote.trim())) setReviewing(null);
            }}
            testID="button-confirm-rework"
          />
        }
      >
        <Field label="What needs to be redone?" required value={reviewNote} onChange={setReviewNote} multiline maxLength={1000} testID="input-rework-note" />
        {reviewError ? <ErrorText>{reviewError}</ErrorText> : null}
      </FormModal>
    </CrmScreen>
  );
}

const styles = StyleSheet.create({
  stats: { flexDirection: "row", gap: 8 },
});
