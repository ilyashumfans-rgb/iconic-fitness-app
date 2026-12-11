import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import {
  ArrowRight,
  ClipboardList,
  Clock3,
  Hammer,
  LifeBuoy,
  Plus,
  Wrench,
} from "lucide-react";
import { StaffCard, StaffLayout } from "@/components/staff/StaffLayout";
import { staffApi, type StaffUser } from "@/lib/staffApi";
import {
  type Ticket,
  formatCategory,
  formatTicketDate,
} from "@/lib/tickets";
import { PriorityBadge, StatusBadge } from "@/components/tickets/TicketBadges";

type OperationsCategory = "maintenance" | "technicians";

function priorityOrder(priority: Ticket["priority"]): number {
  return { urgent: 0, high: 1, medium: 2, low: 3 }[priority];
}

function TicketRows({
  tickets,
  emptyText,
}: {
  tickets: Ticket[];
  emptyText: string;
}) {
  if (tickets.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-500">
        {emptyText}
      </p>
    );
  }

  return (
    <ul className="divide-y divide-slate-100">
      {tickets.map((ticket) => (
        <li key={ticket.id}>
          <Link
            href={`/staff/tickets?ticket=${ticket.id}`}
            className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-slate-900">
                {ticket.subject}
              </span>
              <span className="mt-1 block text-xs text-slate-500">
                #{ticket.id} · {formatCategory(ticket.category)} · updated{" "}
                {formatTicketDate(ticket.updatedAt)}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <PriorityBadge priority={ticket.priority} />
              <StatusBadge status={ticket.status} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function MetricCard({
  label,
  value,
  icon,
  hint,
}: {
  label: string;
  value: number;
  icon: React.ReactNode;
  hint: string;
}) {
  return (
    <StaffCard className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs font-medium text-slate-500">{label}</div>
          <div className="mt-1 text-2xl font-bold text-slate-900">{value}</div>
          <div className="mt-1 text-[11px] text-slate-500">{hint}</div>
        </div>
        <span className="rounded-xl border border-lime-200 bg-lime-50 p-2 text-lime-700">
          {icon}
        </span>
      </div>
    </StaffCard>
  );
}

export default function OperationsDashboard({ staff }: { staff: StaffUser }) {
  const category = staff.staffCategory as OperationsCategory;
  const isMaintenance = category === "maintenance";
  const [assigned, setAssigned] = useState<Ticket[]>([]);
  const [raised, setRaised] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(Boolean(staff.gymId));
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!staff.gymId) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    Promise.all([staffApi.tickets.assigned(), staffApi.tickets.mine()])
      .then(([assignedTickets, raisedTickets]) => {
        if (!active) return;
        setAssigned(assignedTickets);
        setRaised(raisedTickets);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [staff.gymId, reload]);

  const orderedAssigned = useMemo(
    () =>
      [...assigned].sort(
        (a, b) =>
          priorityOrder(a.priority) - priorityOrder(b.priority) ||
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
      ),
    [assigned],
  );
  const activeAssigned = assigned.filter(
    (ticket) => ticket.status === "open" || ticket.status === "in_progress",
  );
  const inProgress = assigned.filter(
    (ticket) => ticket.status === "in_progress",
  );
  const priorityWork = activeAssigned.filter(
    (ticket) => ticket.priority === "urgent" || ticket.priority === "high",
  );
  const orderedRaised = useMemo(
    () =>
      [...raised].sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
      ),
    [raised],
  );
  const title = isMaintenance
    ? "Housekeeping Dashboard"
    : "Technicians Dashboard";

  return (
    <StaffLayout title={title}>
      <div className="mx-auto max-w-6xl space-y-6">
        <StaffCard className="overflow-hidden border-lime-200">
          <div className="bg-gradient-to-r from-lime-50 via-white to-white p-5 sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-5">
              <div className="max-w-2xl">
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-lime-700">
                  {isMaintenance ? (
                    <Wrench className="h-4 w-4" />
                  ) : (
                    <Hammer className="h-4 w-4" />
                  )}
                  {isMaintenance ? "Facilities and upkeep" : "Technical work"}
                </div>
                <h2 className="text-xl font-bold text-slate-900 sm:text-2xl">
                  {isMaintenance
                    ? `Keep ${staff.gymName || "your branch"} running smoothly`
                    : `Your technical queue${staff.gymName ? ` at ${staff.gymName}` : ""}`}
                </h2>
                <p className="mt-2 text-sm text-slate-600">
                  {isMaintenance
                    ? "Review work assigned to you, follow ticket updates, and report facility issues."
                    : "Prioritize assigned technical work, review the latest updates, and report new issues."}
                </p>
                <p className="mt-3 text-xs font-medium text-slate-500">
                  Assigned branch: {staff.gymName || "Not assigned"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {staff.gymId && (
                  <>
                    <Link
                      href={`/staff/tickets?new=1&category=${isMaintenance ? "gym" : "technical"}`}
                      className="inline-flex items-center gap-2 rounded-xl bg-lime-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-lime-600"
                    >
                      <Plus className="h-4 w-4" />
                      {isMaintenance ? "Log an issue" : "Report technical issue"}
                    </Link>
                    <Link
                      href="/staff/tickets"
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-lime-300"
                    >
                      <LifeBuoy className="h-4 w-4" />
                      All my tickets
                    </Link>
                  </>
                )}
              </div>
            </div>
          </div>
        </StaffCard>

        {!staff.gymId ? (
          <StaffCard className="border-amber-200 bg-amber-50/70 p-5">
            <h3 className="font-semibold text-slate-900">Branch not assigned</h3>
            <p className="mt-1 text-sm text-slate-600">
              Ask an admin to assign your branch before using this work dashboard.
            </p>
          </StaffCard>
        ) : (
          <>
            {loading ? (
              <StaffCard className="p-6 text-sm text-slate-500">
                Loading your tickets…
              </StaffCard>
            ) : error ? (
              <StaffCard className="flex flex-wrap items-center justify-between gap-3 border-red-200 bg-red-50 p-5">
                <p role="alert" className="text-sm text-red-700">
                  Couldn’t load your tickets: {error}
                </p>
                <button
                  type="button"
                  onClick={() => setReload((current) => current + 1)}
                  className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-100"
                >
                  Try again
                </button>
              </StaffCard>
            ) : (
              <>
                {isMaintenance ? (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <MetricCard
                      label="Open assignments"
                      value={activeAssigned.filter((t) => t.status === "open").length}
                      hint="Tickets assigned to you"
                      icon={<ClipboardList className="h-5 w-5" />}
                    />
                    <MetricCard
                      label="In progress"
                      value={inProgress.length}
                      hint="Tickets assigned to you"
                      icon={<Clock3 className="h-5 w-5" />}
                    />
                    <MetricCard
                      label="High priority"
                      value={priorityWork.length}
                      hint="Urgent or high priority"
                      icon={<Wrench className="h-5 w-5" />}
                    />
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <MetricCard
                      label="Work in progress"
                      value={inProgress.length}
                      hint="Tickets assigned to you"
                      icon={<Hammer className="h-5 w-5" />}
                    />
                    <MetricCard
                      label="Needs attention"
                      value={priorityWork.length}
                      hint="Urgent or high priority"
                      icon={<Clock3 className="h-5 w-5" />}
                    />
                    <MetricCard
                      label="Open assignments"
                      value={activeAssigned.filter((t) => t.status === "open").length}
                      hint="Tickets assigned to you"
                      icon={<ClipboardList className="h-5 w-5" />}
                    />
                  </div>
                )}

                <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
                  <StaffCard className="p-5">
                    <div className="mb-4 flex items-center justify-between gap-3">
                      <div>
                        <h3 className="font-bold text-slate-900">
                          {isMaintenance ? "Assigned maintenance work" : "Assigned technical work"}
                        </h3>
                        <p className="mt-1 text-xs text-slate-500">
                          Ordered by priority, then latest update
                        </p>
                      </div>
                      <Link
                        href="/staff/tickets"
                        className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-lime-700 hover:text-lime-800"
                      >
                        Open tickets <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                    {isMaintenance ? (
                      <TicketRows
                        tickets={orderedAssigned}
                        emptyText="No tickets are assigned to you yet."
                      />
                    ) : (
                      <>
                        <h4 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                          In progress
                        </h4>
                        <TicketRows
                          tickets={inProgress.sort(
                            (a, b) =>
                              priorityOrder(a.priority) - priorityOrder(b.priority) ||
                              new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
                          )}
                          emptyText="No assigned tickets are marked in progress."
                        />
                        <h4 className="mb-3 mt-6 text-xs font-semibold uppercase tracking-wide text-slate-500">
                          Other assigned work
                        </h4>
                        <TicketRows
                          tickets={orderedAssigned.filter(
                            (ticket) => ticket.status !== "in_progress",
                          )}
                          emptyText="No other tickets are assigned to you."
                        />
                      </>
                    )}
                  </StaffCard>

                  <div className="space-y-4">
                    <StaffCard className="p-5">
                      <h3 className="mb-4 font-bold text-slate-900">
                        {isMaintenance ? "Requests you raised" : "Latest reported issues"}
                      </h3>
                      <TicketRows
                        tickets={orderedRaised.slice(0, 5)}
                        emptyText="You haven’t raised any tickets yet."
                      />
                    </StaffCard>
                    <StaffCard className="border-slate-200 bg-slate-50/80 p-4">
                      <h3 className="text-sm font-semibold text-slate-800">
                        {isMaintenance ? "Facility records" : "Equipment records"}
                      </h3>
                      <p className="mt-1 text-xs leading-5 text-slate-600">
                        Equipment inventory and scheduled maintenance records
                        aren’t tracked in this portal. Use tickets to record
                        issues and follow their updates.
                      </p>
                    </StaffCard>
                  </div>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </StaffLayout>
  );
}
