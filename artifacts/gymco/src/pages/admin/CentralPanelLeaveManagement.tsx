import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListCentralPanelLeaveRequestsQueryKey,
  listCentralPanelLeaveRequests,
  useListCentralPanelLeaveRequests,
  useReviewCentralPanelLeaveRequest,
} from "@workspace/api-client-react";
import { Building2, CalendarDays, Check, Clock3, Loader2, UserRound, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

type LeaveStatus = "all" | "pending" | "approved" | "rejected";
type Decision = "approved" | "rejected";
type StaffLeaveRequest = Awaited<ReturnType<typeof listCentralPanelLeaveRequests>>["requests"][number];

const FILTERS: { value: LeaveStatus; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "all", label: "All requests" },
];

function formatLeaveDate(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

function formatStatus(status: string): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : "Could not complete this action. Please try again.";
}

function RequestCard({
  request,
  onReview,
  busy,
}: {
  request: StaffLeaveRequest;
  onReview: (request: StaffLeaveRequest, decision: Decision) => void;
  busy: boolean;
}) {
  const leaveDateValue = String(request.leaveDate);
  return (
    <article
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
      data-testid={`leave-request-${request.id}`}
    >
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-start">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="break-words text-base font-bold text-slate-900">{request.staffName}</h3>
            <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${
              request.status === "pending"
                ? "bg-amber-50 text-amber-800"
                : request.status === "approved"
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-rose-50 text-rose-700"
            }`}>
              {request.status === "pending" ? <Clock3 className="h-3.5 w-3.5" /> : null}
              {formatStatus(request.status)}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <UserRound className="h-4 w-4" />
              {request.staffCategory || "Staff"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Building2 className="h-4 w-4" />
              {request.gymName || "Branch not assigned"}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 rounded-lg bg-orange-50 px-3 py-2 text-sm font-semibold text-orange-800">
          <CalendarDays className="h-4 w-4" />
          <time dateTime={leaveDateValue.slice(0, 10)}>
            {formatLeaveDate(leaveDateValue)}
          </time>
        </div>
      </div>

      <div className="mt-4 rounded-lg bg-slate-50 px-4 py-3">
        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Reason for leave</p>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-slate-800">{request.reason}</p>
      </div>

      <div className="mt-4 flex flex-col justify-between gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center">
        <p className="text-xs text-slate-500">
          Submitted {formatLeaveDate(request.createdAt)}
          {request.reviewerNote ? <span className="mt-1 block text-slate-600">Review note: {request.reviewerNote}</span> : null}
        </p>
        {request.status === "pending" ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => onReview(request, "approved")}
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
              data-testid={`button-approve-leave-${request.id}`}
            >
              <Check className="h-4 w-4" />
              Approve
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onReview(request, "rejected")}
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-rose-200 bg-white px-4 text-sm font-semibold text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
              data-testid={`button-reject-leave-${request.id}`}
            >
              <X className="h-4 w-4" />
              Reject
            </button>
          </div>
        ) : null}
      </div>
    </article>
  );
}

export default function CentralPanelLeaveManagement() {
  const client = useQueryClient();
  const [filter, setFilter] = useState<LeaveStatus>("pending");
  const [decision, setDecision] = useState<{ request: StaffLeaveRequest; status: Decision } | null>(null);
  const [reviewerNote, setReviewerNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.title = "Leave Management | Iconic Fitness Central Panel";
  }, []);

  const query = useListCentralPanelLeaveRequests(
    { status: filter },
    {
      query: {
        queryKey: getListCentralPanelLeaveRequestsQueryKey({ status: filter }),
        staleTime: 0,
        refetchOnMount: "always",
      },
    },
  );

  const review = useReviewCentralPanelLeaveRequest({
    mutation: {
      onSuccess: async () => {
        setDecision(null);
        setReviewerNote("");
        setError(null);
        await client.invalidateQueries({
          queryKey: getListCentralPanelLeaveRequestsQueryKey(),
        });
      },
      onError: (reason) => setError(message(reason)),
    },
  });

  const submitReview = () => {
    if (!decision || review.isPending) return;
    const note = reviewerNote.trim();
    if (decision.status === "rejected" && !note) {
      setError("Add a short note explaining why this request is being rejected.");
      return;
    }
    setError(null);
    review.mutate({
      id: decision.request.id,
      data: {
        status: decision.status,
        ...(note ? { reviewerNote: note } : {}),
      },
    });
  };

  const openDecision = (request: StaffLeaveRequest, status: Decision) => {
    setError(null);
    setReviewerNote("");
    setDecision({ request, status });
  };

  return (
    <section className="space-y-5 pb-8" data-testid="central-panel-leave-management">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-orange-700">People operations</p>
          <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-950">Leave Management</h2>
          <p className="mt-1 text-sm text-slate-600">Review staff leave requests and record a clear decision.</p>
        </div>
        <button
          type="button"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
          className="inline-flex min-h-10 items-center justify-center gap-2 self-start rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 sm:self-auto"
          data-testid="button-refresh-leave-requests"
        >
          {query.isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200" role="tablist" aria-label="Filter leave requests">
        {FILTERS.map((item) => (
          <button
            type="button"
            key={item.value}
            role="tab"
            aria-selected={filter === item.value}
            onClick={() => setFilter(item.value)}
            className={`min-h-11 border-b-2 px-4 text-sm font-semibold transition ${
              filter === item.value
                ? "border-orange-600 text-orange-700"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
            data-testid={`tab-leaves-${item.value}`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error ? (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" data-testid="error-leave-management">
          {error}
        </div>
      ) : null}
      {query.isLoading ? (
        <div role="status" className="rounded-xl border border-slate-200 bg-white px-4 py-12 text-center text-sm text-slate-600" data-testid="status-leaves-loading">
          <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />
          Loading leave requests…
        </div>
      ) : query.isError ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-white px-4 py-8 text-center" data-testid="error-leaves-loading">
          <p className="text-sm text-rose-800">{message(query.error)}</p>
          <button type="button" onClick={() => void query.refetch()} className="mt-3 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50" data-testid="button-retry-leaves">
            Try again
          </button>
        </div>
      ) : (query.data?.requests.length ?? 0) === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-14 text-center" data-testid="text-leaves-empty">
          <CalendarDays className="mx-auto h-8 w-8 text-slate-400" />
          <h3 className="mt-3 text-base font-bold text-slate-800">No {filter === "all" ? "" : `${filter} `}leave requests</h3>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
            Staff requests will appear here after they submit a leave date and reason from the application.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm font-medium text-slate-500" data-testid="text-leave-request-count">
            {query.data!.requests.length} {filter === "all" ? "total" : filter} request{query.data!.requests.length === 1 ? "" : "s"}
          </p>
          {query.data!.requests.map((request) => (
            <RequestCard
              key={request.id}
              request={request}
              onReview={openDecision}
              busy={review.isPending}
            />
          ))}
        </div>
      )}

      <Dialog
        open={decision !== null}
        onOpenChange={(open) => {
          if (!open && !review.isPending) {
            setDecision(null);
            setReviewerNote("");
            setError(null);
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{decision?.status === "approved" ? "Approve leave request?" : "Reject leave request?"}</DialogTitle>
            <DialogDescription>
              {decision
                ? `${decision.request.staffName} · ${formatLeaveDate(decision.request.leaveDate)}`
                : "Review this staff leave request."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{decision?.request.reason}</p>
            <label htmlFor="leave-review-note" className="block text-sm font-semibold text-slate-800">
              {decision?.status === "rejected" ? "Reason for rejection" : "Note for staff"}
              {decision?.status === "rejected" ? <span className="text-rose-600"> *</span> : <span className="font-normal text-slate-500"> (optional)</span>}
            </label>
            <Textarea
              id="leave-review-note"
              value={reviewerNote}
              onChange={(event) => setReviewerNote(event.target.value)}
              maxLength={1000}
              rows={3}
              placeholder={decision?.status === "rejected" ? "Explain why this leave cannot be approved" : "Add a note for the staff member"}
              data-testid="textarea-leave-review-note"
            />
          </div>
          <DialogFooter>
            <button type="button" disabled={review.isPending} onClick={() => setDecision(null)} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
              Cancel
            </button>
            <button
              type="button"
              disabled={review.isPending}
              onClick={submitReview}
              className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-60 ${
                decision?.status === "approved" ? "bg-emerald-600 hover:bg-emerald-700" : "bg-rose-600 hover:bg-rose-700"
              }`}
              data-testid="button-confirm-leave-review"
            >
              {review.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {decision?.status === "approved" ? "Confirm approval" : "Confirm rejection"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
