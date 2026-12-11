import { useEffect, useMemo, useState } from "react";
import { partnerApi, type TrainerBookingRow } from "@/lib/partnerApi";
import { TrainerBookingsTable } from "@/components/TrainerBookingsTable";

export function PartnerTrainerBookingsPanel() {
  const [rows, setRows] = useState<TrainerBookingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    partnerApi.trainerBookings
      .list()
      .then((result) => {
        if (active) setRows(result);
      })
      .catch((error) => {
        if (active) setErr(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const paid = useMemo(() => rows.filter((row) => row.status === "paid"), [rows]);

  if (loading) {
    return (
      <p
        className="text-sm text-muted-foreground"
        role="status"
        data-testid="status-pt-bookings-loading"
      >
        Loading PT bookings…
      </p>
    );
  }
  if (err) {
    return (
      <p className="text-sm text-destructive" role="alert" data-testid="status-pt-bookings-error">
        {err}
      </p>
    );
  }

  return (
    <TrainerBookingsTable
      rows={rows}
      summary={`${paid.length} paid · ₹${paid.reduce((sum, row) => sum + row.amountInr, 0).toLocaleString("en-IN")} collected`}
      loadTrainers={(branchId) => partnerApi.yoactiv.trainers(branchId)}
      onAssign={(id, body) => partnerApi.trainerBookings.assign(id, body)}
      sessionApi={{
        list: (id) => partnerApi.trainerBookings.sessions(id),
        add: (id, body) => partnerApi.trainerBookings.addSession(id, body),
        setStatus: (id, sessionId, status) =>
          partnerApi.trainerBookings.setSessionStatus(id, sessionId, status),
        remove: (id, sessionId) =>
          partnerApi.trainerBookings.deleteSession(id, sessionId),
      }}
    />
  );
}
