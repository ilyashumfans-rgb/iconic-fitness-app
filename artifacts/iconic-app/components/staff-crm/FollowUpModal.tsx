import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppText } from "@/components/AppText";
import { S } from "@/components/staff-dashboard/shared";
import {
  callTasksApi,
  istDay,
  istLocalToIso,
  shiftDay,
  type CallTask,
} from "@/lib/staffCrm";

import { ChipRow, crmStyles, ErrorText, Field, FormModal, PrimaryButton, SelectField } from "./ui";

export const FOLLOW_UP_TYPES = ["Follow-up Call", "Trial Appointment", "Appointment"];
export const TASK_CALL_TYPES = ["Welcome Call", "Upgrade Call", "Renewal Call", "Follow-up Call", "Appointment", "Other"];

function nextHour(): { day: string; time: string } {
  const t = new Date(Date.now() + 60 * 60 * 1000 + 330 * 60_000);
  return { day: t.toISOString().slice(0, 10), time: t.toISOString().slice(11, 16) };
}

/**
 * Schedule a call task for an enquiry (web "Schedule follow-up" on the enquiry
 * register and "Schedule call" on the taskboard). Both post the same task API.
 */
export function ScheduleCallModal({
  visible,
  onClose,
  onSaved,
  lead,
  leadChoices,
  assignees,
  callTypes = FOLLOW_UP_TYPES,
  requireAssignee = true,
}: {
  visible: boolean;
  onClose: () => void;
  onSaved: (task: CallTask) => void;
  /** Fixed enquiry (from the register). When absent, pick from leadChoices. */
  lead?: { id: number; name: string } | null;
  leadChoices?: { id: number; label: string }[];
  /** Assignee display names. */
  assignees: string[];
  callTypes?: string[];
  requireAssignee?: boolean;
}) {
  const [leadId, setLeadId] = useState("");
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  const [callType, setCallType] = useState(callTypes[0]!);
  const [assignee, setAssignee] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const n = nextHour();
    setLeadId(lead ? String(lead.id) : "");
    setDay(n.day);
    setTime(n.time);
    setCallType(callTypes[0]!);
    setAssignee(assignees.length === 1 ? assignees[0]! : "");
    setNotes("");
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, lead?.id]);

  const save = async () => {
    const id = Number(leadId);
    if (!id) return setError("Choose an enquiry.");
    const scheduledAt = istLocalToIso(`${day} ${time}`);
    if (!scheduledAt) return setError("Enter a valid date (YYYY-MM-DD) and time (HH:MM).");
    if (requireAssignee && !assignee) return setError("Choose a staff member for this follow-up.");
    if (requireAssignee && callType !== "Follow-up Call" && !notes.trim()) {
      return setError("Add the appointment purpose or instructions.");
    }
    setError("");
    setSaving(true);
    try {
      const task = await callTasksApi.create({
        leadId: id,
        scheduledAt,
        callType,
        ...(assignee ? { assignedTo: assignee } : {}),
        notes: notes.trim(),
      });
      onSaved(task);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the follow-up.");
    } finally {
      setSaving(false);
    }
  };

  const today = istDay();
  return (
    <FormModal
      visible={visible}
      title={lead ? `Follow-up · ${lead.name}` : "Schedule call"}
      onClose={onClose}
      footer={
        <>
          <View style={crmStyles.col}>
            <PrimaryButton tone="light" label="Cancel" onPress={onClose} />
          </View>
          <View style={crmStyles.col}>
            <PrimaryButton label="Save" icon="check" busy={saving} onPress={() => void save()} testID="button-save-followup" />
          </View>
        </>
      }
    >
      {!lead && leadChoices ? (
        <SelectField
          label="Enquiry"
          required
          value={leadId}
          onChange={setLeadId}
          options={leadChoices.map((l) => ({ value: String(l.id), label: l.label }))}
          placeholder={leadChoices.length ? "Choose an open enquiry" : "No open enquiries"}
        />
      ) : null}
      <View style={{ gap: 6 }}>
        <AppText weight="600" size={12} color={S.muted}>
          Date
        </AppText>
        <ChipRow
          value={day === today ? "today" : day === shiftDay(today, 1) ? "tomorrow" : day === shiftDay(today, 2) ? "after" : "custom"}
          onChange={(v) => v !== "custom" && setDay(v === "today" ? today : v === "tomorrow" ? shiftDay(today, 1) : shiftDay(today, 2))}
          options={[
            { value: "today", label: "Today" },
            { value: "tomorrow", label: "Tomorrow" },
            { value: "after", label: "Day after" },
            { value: "custom", label: "Custom" },
          ]}
        />
      </View>
      <View style={crmStyles.twoCol}>
        <View style={crmStyles.col}>
          <Field label="Date (YYYY-MM-DD)" required value={day} onChange={setDay} maxLength={10} testID="input-followup-date" />
        </View>
        <View style={crmStyles.col}>
          <Field label="Time (HH:MM, 24h)" required value={time} onChange={setTime} maxLength={5} testID="input-followup-time" />
        </View>
      </View>
      <SelectField label="Type" required value={callType} onChange={setCallType} options={callTypes.map((t) => ({ value: t, label: t }))} />
      <SelectField
        label="Assign to"
        required={requireAssignee}
        value={assignee}
        onChange={setAssignee}
        options={[...(requireAssignee ? [] : [{ value: "", label: "Unassigned" }]), ...assignees.map((a) => ({ value: a, label: a }))]}
        placeholder={assignees.length ? "Choose staff" : "No staff available"}
      />
      <Field
        label={callType === "Follow-up Call" ? "Notes" : "Purpose / instructions"}
        required={requireAssignee && callType !== "Follow-up Call"}
        value={notes}
        onChange={setNotes}
        multiline
        maxLength={1000}
      />
      <ErrorText>{error}</ErrorText>
    </FormModal>
  );
}
