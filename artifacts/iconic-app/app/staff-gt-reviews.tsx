import { Feather } from "@expo/vector-icons";
import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";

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
} from "@/components/staff-crm/ui";
import { Stars } from "@/components/staff-dashboard/GtChips";
import { istShortDate, type GtReview } from "@/components/staff-dashboard/gt";
import { S, useStaffJson } from "@/components/staff-dashboard/shared";
import { StatusChip } from "@/components/staff-dashboard/studio";
import { staffFetch } from "@/lib/staffSession";

type Filter = "new" | "mine" | "all";

/** Member reviews for the GT's branch; a GT can take one as a task and resolve it. */
export default function StaffGtReviewsScreen() {
  const list = useStaffJson<{
    rows: GtReview[];
    summary: { total: number; avg: number | null };
  }>("/staff/gt/reviews");
  const [filter, setFilter] = useState<Filter>("new");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [resolving, setResolving] = useState<GtReview | null>(null);
  const [note, setNote] = useState("");
  const [modalError, setModalError] = useState("");

  const rows = list.data?.rows ?? [];
  const untaken = rows.filter((r) => !r.taskId);
  const mine = rows.filter((r) => r.mine);
  const shown = filter === "new" ? untaken : filter === "mine" ? mine : rows;

  const take = async (r: GtReview) => {
    setError("");
    setBusyId(r.id);
    try {
      const res = await staffFetch(`/staff/gt/reviews/${r.id}/take`, {
        method: "POST",
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) setError(body.error ?? "Could not take this review.");
      else setFilter("mine");
      await list.reload();
    } catch {
      setError("Network problem — please try again.");
    } finally {
      setBusyId(null);
    }
  };

  const resolve = async () => {
    if (!resolving?.taskId) return;
    setModalError("");
    if (note.trim().length < 3)
      return setModalError("Write what you did for this member.");
    setBusyId(resolving.id);
    try {
      const res = await staffFetch(
        `/staff/gt/review-tasks/${resolving.taskId}/resolve`,
        { method: "POST", body: JSON.stringify({ note: note.trim() }) },
      );
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) return setModalError(body.error ?? "Could not resolve.");
      setResolving(null);
      setNote("");
      void list.reload();
    } catch {
      setModalError("Network problem — please try again.");
    } finally {
      setBusyId(null);
    }
  };

  const summary = list.data?.summary;

  return (
    <CrmScreen
      title="Member Feedback & Ratings"
      subtitle="Reviews members gave your branch"
    >
      <ScrollView contentContainerStyle={crmStyles.list}>
        <View style={[crmStyles.rowCard, styles.summary]}>
          <View style={styles.scoreBubble}>
            <AppText weight="700" size={24} color={S.greenDeep}>
              {summary?.avg ?? "—"}
            </AppText>
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <Stars rating={summary?.avg ?? 0} size={18} />
            <AppText size={12.5} color={S.muted}>
              {summary?.total ?? 0} member review
              {summary?.total === 1 ? "" : "s"} · {untaken.length} not taken yet
            </AppText>
          </View>
        </View>

        <ChipRow<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: "new", label: "To take", count: untaken.length },
            {
              value: "mine",
              label: "My review tasks",
              count: mine.filter((r) => r.taskStatus === "open").length,
            },
            { value: "all", label: "All" },
          ]}
          testIDPrefix="reviews-filter"
        />
        {error ? <ErrorText>{error}</ErrorText> : null}
        {list.error ? <ErrorText>{list.error}</ErrorText> : null}
        {!list.loading && shown.length === 0 ? (
          <EmptyState
            icon="star"
            title={
              filter === "new"
                ? "No reviews waiting"
                : filter === "mine"
                  ? "You haven't taken any reviews"
                  : "No member reviews yet"
            }
            body="Reviews members post for your branch appear here."
          />
        ) : null}
        {shown.map((r) => (
          <View key={r.id} style={crmStyles.rowCard}>
            <View style={styles.head}>
              <View style={styles.avatar}>
                <AppText weight="700" size={14} color={S.greenDeep}>
                  {r.reviewerName.slice(0, 1).toUpperCase()}
                </AppText>
              </View>
              <View style={{ flex: 1 }}>
                <AppText weight="700" size={14} color={S.text}>
                  {r.reviewerName}
                </AppText>
                <View style={styles.inline}>
                  <Stars rating={r.rating} />
                  <AppText size={11.5} color={S.muted}>
                    {r.rating.toFixed(1)} · {istShortDate(r.createdAt)}
                    {r.aboutTrainer ? " · about a trainer" : ""}
                  </AppText>
                </View>
              </View>
              {r.taskStatus === "resolved" ? (
                <StatusChip label="Resolved" tone="green" />
              ) : r.taskId ? (
                <StatusChip
                  label={
                    r.mine
                      ? "My task"
                      : `Taken by ${r.takenByName ?? "trainer"}`
                  }
                  tone={r.mine ? "orange" : "grey"}
                />
              ) : r.rating <= 3 ? (
                <StatusChip label="Needs attention" tone="red" />
              ) : null}
            </View>
            <AppText size={13} color={S.text}>
              {r.text}
            </AppText>
            {r.taskStatus === "resolved" && r.taskNote ? (
              <View style={styles.inline}>
                <Feather name="check-circle" size={13} color={S.success} />
                <AppText size={12} color={S.muted} style={{ flex: 1 }}>
                  {r.takenByName}: {r.taskNote}
                </AppText>
              </View>
            ) : null}
            {!r.taskId ? (
              <PrimaryButton
                label="Take this task"
                icon="user-check"
                small
                onPress={() => take(r)}
                busy={busyId === r.id}
                testID={`review-take-${r.id}`}
              />
            ) : r.mine && r.taskStatus === "open" ? (
              <PrimaryButton
                label="Mark resolved"
                icon="check"
                small
                tone="dark"
                onPress={() => {
                  setNote("");
                  setModalError("");
                  setResolving(r);
                }}
                testID={`review-resolve-${r.id}`}
              />
            ) : null}
          </View>
        ))}
      </ScrollView>
      <FormModal
        visible={!!resolving}
        title={
          resolving
            ? `Resolve ${resolving.reviewerName}'s review`
            : "Resolve review"
        }
        onClose={() => setResolving(null)}
        footer={
          <PrimaryButton
            label="Mark resolved"
            icon="check"
            onPress={resolve}
            busy={busyId === resolving?.id}
            testID="review-resolve-confirm"
          />
        }
      >
        {resolving ? (
          <View style={crmStyles.rowCard}>
            <Stars rating={resolving.rating} />
            <AppText size={13} color={S.text}>
              {resolving.text}
            </AppText>
          </View>
        ) : null}
        <Field
          label="What did you do for this member?"
          value={note}
          onChange={setNote}
          multiline
          maxLength={1000}
          required
          placeholder="e.g. Called the member, fixed the timing issue, booked a guided session"
          testID="review-resolve-note"
        />
        {modalError ? <ErrorText>{modalError}</ErrorText> : null}
      </FormModal>
    </CrmScreen>
  );
}

const styles = StyleSheet.create({
  summary: { flexDirection: "row", alignItems: "center", gap: 14 },
  scoreBubble: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: S.greenSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  head: { flexDirection: "row", alignItems: "center", gap: 10 },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: S.greenSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  inline: { flexDirection: "row", alignItems: "center", gap: 6 },
});
