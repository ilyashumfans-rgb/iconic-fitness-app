import { useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  exportAdminIconicRewardsReport,
  getGetAdminIconicRewardsOverviewQueryKey,
  getListAdminIconicRewardsAdjustmentsQueryKey,
  getListAdminIconicRewardsGiftClaimsQueryKey,
  getListAdminIconicRewardsGiftsQueryKey,
  getListAdminIconicRewardsReferralsQueryKey,
  useDecideAdminIconicRewardsAdjustment,
  useGetAdminIconicRewardsOverview,
  useListAdminIconicRewardsAdjustments,
  useListAdminIconicRewardsGiftClaims,
  useListAdminIconicRewardsGifts,
  useListAdminIconicRewardsReferrals,
  useRequestAdminIconicRewardsAdjustment,
  useReviewAdminIconicRewardsReferral,
  useReverseAdminIconicRewardsReferral,
  useUpdateAdminIconicRewardsGift,
  useUpdateAdminIconicRewardsGiftClaim,
  type IconicRewardsAdminReferral,
  type IconicRewardsGift,
  type IconicRewardsGiftClaimUpdateInputAction,
} from "@workspace/api-client-react";
import { Download, Gift, RefreshCw, ShieldCheck } from "lucide-react";

type RewardsTab = "overview" | "referrals" | "gifts" | "adjustments";

const TABS: { id: RewardsTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "referrals", label: "Referrals" },
  { id: "gifts", label: "Gifts & claims" },
  { id: "adjustments", label: "Adjustments" },
];

const inputClass =
  "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";

function inr(amount: number) {
  return `₹${Math.round(amount).toLocaleString("en-IN")}`;
}

function statusLabel(value: string) {
  return value.replaceAll("_", " ");
}

function Metric({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className="mt-2 text-2xl font-black tracking-tight">{value}</p>
      {sub ? <p className="mt-1 text-xs text-muted-foreground">{sub}</p> : null}
    </div>
  );
}

function GiftEditor({
  gift,
  onSave,
  saving,
}: {
  gift: IconicRewardsGift;
  onSave: (giftId: number, data: {
    name: string;
    description: string;
    inventory: number;
    costInr: number;
    isActive: boolean;
  }) => void;
  saving: boolean;
}) {
  const [name, setName] = useState(gift.name);
  const [description, setDescription] = useState(gift.description);
  const [inventory, setInventory] = useState(String(gift.inventory));
  const [costInr, setCostInr] = useState(String(gift.costInr));
  const [isActive, setIsActive] = useState(gift.isActive);

  return (
    <form
      className="rounded-xl border border-border bg-card p-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(gift.id, {
          name: name.trim(),
          description: description.trim(),
          inventory: Math.max(0, Math.floor(Number(inventory) || 0)),
          costInr: Math.max(0, Math.floor(Number(costInr) || 0)),
          isActive,
        });
      }}
      data-testid={`form-gift-${gift.id}`}
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="font-bold">{gift.milestoneCount}-referral gift</h3>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(event) => setIsActive(event.target.checked)}
            data-testid={`input-gift-active-${gift.id}`}
          />
          Available to members
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-medium text-muted-foreground">
          Gift name
          <input
            className={inputClass}
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
            maxLength={120}
            data-testid={`input-gift-name-${gift.id}`}
          />
        </label>
        <label className="text-xs font-medium text-muted-foreground">
          Inventory quantity
          <input
            className={inputClass}
            type="number"
            min={0}
            step={1}
            value={inventory}
            onChange={(event) => setInventory(event.target.value)}
            required
            data-testid={`input-gift-inventory-${gift.id}`}
          />
        </label>
        <label className="text-xs font-medium text-muted-foreground">
          Description
          <input
            className={inputClass}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={500}
            data-testid={`input-gift-description-${gift.id}`}
          />
        </label>
        <label className="text-xs font-medium text-muted-foreground">
          Unit cost (₹)
          <input
            className={inputClass}
            type="number"
            min={0}
            step={1}
            value={costInr}
            onChange={(event) => setCostInr(event.target.value)}
            required
            data-testid={`input-gift-cost-${gift.id}`}
          />
        </label>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          {gift.inventory} currently in stock · collected cost is tracked in reports
        </p>
        <button
          type="submit"
          disabled={saving || !name.trim()}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50"
          data-testid={`button-save-gift-${gift.id}`}
        >
          {saving ? "Saving…" : "Save gift"}
        </button>
      </div>
    </form>
  );
}

export function IconicRewardsContent({ embedded = false }: { embedded?: boolean }) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<RewardsTab>("overview");
  const [referralStatusFilter, setReferralStatusFilter] = useState("");
  const [reviewStatusFilter, setReviewStatusFilter] = useState("");
  const [branchFilter, setBranchFilter] = useState("");
  const [referralSearch, setReferralSearch] = useState("");
  const [exporting, setExporting] = useState(false);
  const [actionError, setActionError] = useState("");
  const [adjustmentForm, setAdjustmentForm] = useState({
    userId: "",
    pointsDelta: "",
    reason: "",
  });

  const referralParams = useMemo(
    () => ({
      ...(referralStatusFilter ? { status: referralStatusFilter } : {}),
      ...(reviewStatusFilter ? { reviewStatus: reviewStatusFilter } : {}),
      ...(branchFilter ? { branchId: Number(branchFilter) } : {}),
      ...(referralSearch.trim() ? { query: referralSearch.trim() } : {}),
    }),
    [referralStatusFilter, reviewStatusFilter, branchFilter, referralSearch],
  );
  const overviewQuery = useGetAdminIconicRewardsOverview();
  const referralsQuery = useListAdminIconicRewardsReferrals(referralParams, {
    query: { queryKey: getListAdminIconicRewardsReferralsQueryKey(referralParams) },
  });
  const giftsQuery = useListAdminIconicRewardsGifts();
  const claimsQuery = useListAdminIconicRewardsGiftClaims();
  const adjustmentsQuery = useListAdminIconicRewardsAdjustments();
  const reviewReferral = useReviewAdminIconicRewardsReferral();
  const reverseReferral = useReverseAdminIconicRewardsReferral();
  const updateGift = useUpdateAdminIconicRewardsGift();
  const updateClaim = useUpdateAdminIconicRewardsGiftClaim();
  const requestAdjustment = useRequestAdminIconicRewardsAdjustment();
  const decideAdjustment = useDecideAdminIconicRewardsAdjustment();

  const invalidateRewards = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: getGetAdminIconicRewardsOverviewQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getListAdminIconicRewardsReferralsQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getListAdminIconicRewardsGiftsQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getListAdminIconicRewardsGiftClaimsQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getListAdminIconicRewardsAdjustmentsQueryKey() }),
    ]);
  };

  const askReason = (action: string) => {
    const reason = window.prompt(`${action}. Enter a reason (at least 8 characters):`)?.trim() ?? "";
    if (reason.length < 8) {
      setActionError("Enter a reason with at least 8 characters.");
      return null;
    }
    setActionError("");
    return reason;
  };

  const runReview = async (
    referral: IconicRewardsAdminReferral,
    action: "verify" | "flag" | "clear",
  ) => {
    const reason = askReason(`${actionLabel(action)} referral #${referral.id}`);
    if (!reason) return;
    try {
      await reviewReferral.mutateAsync({
        referralId: referral.id,
        data: { action, reason },
      });
      await invalidateRewards();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not update referral.");
    }
  };

  const runReverse = async (referral: IconicRewardsAdminReferral) => {
    const confirmed = window.confirm(
      "Confirm that the payment has already been refunded through the payment provider. This will mark it refunded and reverse Iconic Rewards credits.",
    );
    if (!confirmed) return;
    const reason = askReason(`Mark purchase #${referral.purchaseId} as refunded`);
    if (!reason) return;
    try {
      await reverseReferral.mutateAsync({
        referralId: referral.id,
        data: { reason },
      });
      await invalidateRewards();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not reverse referral rewards.");
    }
  };

  const saveGift = async (
    giftId: number,
    data: {
      name: string;
      description: string;
      inventory: number;
      costInr: number;
      isActive: boolean;
    },
  ) => {
    setActionError("");
    try {
      await updateGift.mutateAsync({ giftId, data });
      await invalidateRewards();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not save gift.");
    }
  };

  const changeClaim = async (
    claimId: number,
    action: IconicRewardsGiftClaimUpdateInputAction,
  ) => {
    let reason = "";
    if (action === "cancel") {
      const cancellationReason = askReason("Cancel this gift request");
      if (!cancellationReason) return;
      reason = cancellationReason;
    }
    try {
      await updateClaim.mutateAsync({
        claimId,
        data: { action, note: reason },
      });
      await invalidateRewards();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not update gift claim.");
    }
  };

  const submitAdjustment = async (event: FormEvent) => {
    event.preventDefault();
    const userId = Number(adjustmentForm.userId);
    const pointsDelta = Number(adjustmentForm.pointsDelta);
    if (!Number.isInteger(userId) || userId < 1 || !Number.isInteger(pointsDelta) || pointsDelta === 0) {
      setActionError("Enter a valid member ID and a non-zero whole-number points adjustment.");
      return;
    }
    if (adjustmentForm.reason.trim().length < 8) {
      setActionError("Adjustment reason must be at least 8 characters.");
      return;
    }
    try {
      await requestAdjustment.mutateAsync({
        data: { userId, pointsDelta, reason: adjustmentForm.reason.trim() },
      });
      setAdjustmentForm({ userId: "", pointsDelta: "", reason: "" });
      setActionError("");
      await invalidateRewards();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not request adjustment.");
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    setActionError("");
    try {
      const csv = await exportAdminIconicRewardsReport(
        branchFilter ? { branchId: Number(branchFilter) } : undefined,
      );
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "iconic-rewards-report.csv";
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not export the report.");
    } finally {
      setExporting(false);
    }
  };

  if (overviewQuery.isLoading) {
    return <div className="p-8 text-sm text-muted-foreground">Loading ICONIC REWARDS…</div>;
  }
  if (overviewQuery.isError || !overviewQuery.data) {
    return (
      <div className="space-y-4 p-6">
        <h1 className="text-2xl font-black">ICONIC REWARDS</h1>
        <p className="text-sm text-destructive">Rewards overview could not be loaded.</p>
        <button
          type="button"
          onClick={() => void overviewQuery.refetch()}
          className="rounded-lg border border-border px-4 py-2 text-sm font-semibold"
        >
          Try again
        </button>
      </div>
    );
  }

  const totals = overviewQuery.data.totals;
  const branches = overviewQuery.data.branches;
  const referrals = referralsQuery.data ?? [];
  const gifts = giftsQuery.data ?? [];
  const claims = claimsQuery.data ?? [];
  const adjustments = adjustmentsQuery.data ?? [];

  return (
    <div className={embedded ? "space-y-6" : "space-y-6 p-4 md:p-8"}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-lime-600">Member loyalty program</p>
          <h1 className="mt-1 text-3xl font-black tracking-tight">ICONIC REWARDS</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Review verified referrals, manage physical gift inventory, approve audited adjustments, and track acquisition cost.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void exportCsv()}
          disabled={exporting}
          className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground disabled:opacity-50"
          data-testid="button-export-iconic-rewards"
        >
          <Download size={16} />
          {exporting ? "Preparing…" : "Export CSV"}
        </button>
      </header>

      <nav className="flex flex-wrap gap-2 border-b border-border pb-3" aria-label="ICONIC REWARDS sections">
        {TABS.map((item) => (
          <button
            type="button"
            key={item.id}
            onClick={() => setTab(item.id)}
            aria-current={tab === item.id ? "page" : undefined}
            className={`rounded-lg px-3 py-2 text-sm font-semibold ${tab === item.id ? "bg-primary text-primary-foreground" : "border border-border text-muted-foreground"}`}
            data-testid={`tab-iconic-rewards-${item.id}`}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {actionError ? (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" role="alert">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError("")} aria-label="Dismiss error">×</button>
        </div>
      ) : null}

      {tab === "overview" ? (
        <section className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="Total referrals" value={totals.totalReferrals.toLocaleString("en-IN")} />
            <Metric label="Successful referrals" value={totals.successfulReferrals.toLocaleString("en-IN")} sub={`${totals.conversionRate}% conversion`} />
            <Metric label="Verified collections" value={inr(totals.collectionsInr)} />
            <Metric label="Points outstanding" value={totals.pointsOutstanding.toLocaleString("en-IN")} sub={`${totals.pointsIssued.toLocaleString("en-IN")} issued`} />
            <Metric label="Points redeemed" value={totals.pointsRedeemed.toLocaleString("en-IN")} />
            <Metric label="Points expired" value={totals.pointsExpired.toLocaleString("en-IN")} />
            <Metric label="Physical gift cost" value={inr(totals.giftCostsInr)} />
            <Metric label="Net acquisition cost" value={inr(totals.netAcquisitionCostInr)} sub={`${inr(totals.acquisitionCostPerReferralInr)} per successful referral`} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-border bg-card p-4">
              <h2 className="font-bold">Member tiers</h2>
              <div className="mt-4 grid grid-cols-2 gap-3">
                {([
                  ["Silver", overviewQuery.data.tiers.silver, "10 referrals"],
                  ["Gold", overviewQuery.data.tiers.gold, "20 referrals"],
                  ["Platinum", overviewQuery.data.tiers.platinum, "50 referrals"],
                  ["Iconic", overviewQuery.data.tiers.iconic, "100 referrals"],
                ] as const).map(([label, count, threshold]) => (
                  <div key={label} className="rounded-lg bg-muted/50 p-3">
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <p className="mt-1 text-xl font-black">{count.toLocaleString("en-IN")}</p>
                    <p className="text-[11px] text-muted-foreground">{threshold}</p>
                  </div>
                ))}
              </div>
            </section>
            <section className="rounded-xl border border-border bg-card p-4">
              <h2 className="font-bold">Top referrers</h2>
              {overviewQuery.data.leaderboard.length ? (
                <div className="mt-3 divide-y divide-border">
                  {overviewQuery.data.leaderboard.map((entry, index) => (
                    <div key={entry.userId} className="flex items-center gap-3 py-2">
                      <span className="w-6 text-xs font-bold text-muted-foreground">{index + 1}</span>
                      <span className="flex-1 text-sm font-semibold">{entry.name}</span>
                      <span className="text-xs text-muted-foreground">{entry.tier}</span>
                      <span className="text-sm font-bold">{entry.qualifiedReferrals}</span>
                    </div>
                  ))}
                </div>
              ) : <p className="mt-3 text-sm text-muted-foreground">No qualified referrals yet.</p>}
            </section>
          </div>

          <section className="rounded-xl border border-border bg-card p-4">
            <h2 className="font-bold">Branch performance</h2>
            {branches.length ? (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="text-xs text-muted-foreground">
                    <tr>
                      <th className="py-2">Branch</th><th>Referrals</th><th>Successful</th><th>Conversion</th><th>Collections</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {branches.map((branch) => (
                      <tr key={branch.gymId}>
                        <td className="py-3 font-semibold">{branch.branchName}</td>
                        <td>{branch.referrals}</td><td>{branch.successful}</td><td>{branch.conversionRate}%</td><td>{inr(branch.collectionsInr)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="mt-3 text-sm text-muted-foreground">Branch metrics will appear after membership activity is recorded.</p>}
          </section>
        </section>
      ) : null}

      {tab === "referrals" ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4">
            <label className="min-w-44 flex-1 text-xs font-medium text-muted-foreground">
              Search member or code
              <input className={inputClass} value={referralSearch} onChange={(event) => setReferralSearch(event.target.value)} placeholder="Name, mobile, email or code" data-testid="input-rewards-referral-search" />
            </label>
            <label className="text-xs font-medium text-muted-foreground">
              Referral status
              <select className={inputClass} value={referralStatusFilter} onChange={(event) => setReferralStatusFilter(event.target.value)} data-testid="select-rewards-referral-status">
                <option value="">All statuses</option>
                {["registered", "pending_validation", "qualified", "reversed"].map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}
              </select>
            </label>
            <label className="text-xs font-medium text-muted-foreground">
              Review status
              <select className={inputClass} value={reviewStatusFilter} onChange={(event) => setReviewStatusFilter(event.target.value)} data-testid="select-rewards-review-status">
                <option value="">All reviews</option>
                {["pending", "verified", "flagged", "cleared"].map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}
              </select>
            </label>
            <label className="text-xs font-medium text-muted-foreground">
              Branch
              <select className={inputClass} value={branchFilter} onChange={(event) => setBranchFilter(event.target.value)} data-testid="select-rewards-branch">
                <option value="">All branches</option>
                {branches.map((branch) => <option key={branch.gymId} value={branch.gymId}>{branch.branchName}</option>)}
              </select>
            </label>
            <button type="button" onClick={() => void referralsQuery.refetch()} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-semibold" aria-label="Refresh referrals">
              <RefreshCw size={15} /> Refresh
            </button>
          </div>
          {referralsQuery.isLoading ? <p className="p-4 text-sm text-muted-foreground">Loading referrals…</p> : referralsQuery.isError ? <p className="p-4 text-sm text-destructive">Referrals could not be loaded.</p> : referrals.length ? (
            <div className="space-y-3">
              {referrals.map((referral) => (
                <article key={referral.id} className="rounded-xl border border-border bg-card p-4" data-testid={`row-rewards-referral-${referral.id}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-bold">{referral.referredName} <span className="font-normal text-muted-foreground">→</span> {referral.referrerName}</h3>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Code {referral.referralCode} · {referral.branchName || "Branch not recorded"} · {referral.purchaseId ? `purchase #${referral.purchaseId}` : "no purchase"}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold">{statusLabel(referral.status)}</span>
                      <span className="rounded-full border border-border px-2.5 py-1 text-xs">{statusLabel(referral.reviewStatus)}</span>
                    </div>
                  </div>
                  <div className="mt-3 grid gap-2 text-xs text-muted-foreground sm:grid-cols-3">
                    <span>Payment: {statusLabel(referral.paymentStatus)}</span>
                    <span>Verified collection: {inr(referral.amountInr)}</span>
                    <span>Registered: {new Date(referral.registeredAt).toLocaleDateString("en-IN")}</span>
                  </div>
                  {referral.suspiciousReason ? <p className="mt-3 rounded-lg bg-amber-500/10 p-2 text-xs text-amber-700">Review note: {referral.suspiciousReason}</p> : null}
                  {referral.reviewNote ? <p className="mt-2 text-xs text-muted-foreground">Admin note: {referral.reviewNote}</p> : null}
                  <div className="mt-4 flex flex-wrap gap-2">
                    {referral.reviewStatus !== "verified" ? <button type="button" onClick={() => void runReview(referral, "verify")} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white">Verify payment</button> : null}
                    {referral.reviewStatus !== "flagged" ? <button type="button" onClick={() => void runReview(referral, "flag")} className="rounded-lg border border-amber-500/50 px-3 py-2 text-xs font-bold text-amber-700">Flag for review</button> : null}
                    {referral.reviewStatus === "flagged" ? <button type="button" onClick={() => void runReview(referral, "clear")} className="rounded-lg border border-border px-3 py-2 text-xs font-bold">Clear flag</button> : null}
                    {referral.purchaseId > 0 && referral.paymentStatus === "paid" && referral.status !== "reversed" ? <button type="button" onClick={() => void runReverse(referral)} className="rounded-lg border border-destructive/40 px-3 py-2 text-xs font-bold text-destructive">Mark refunded & reverse rewards</button> : null}
                  </div>
                </article>
              ))}
            </div>
          ) : <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No referral records match these filters.</div>}
        </section>
      ) : null}

      {tab === "gifts" ? (
        <section className="space-y-6">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Gift size={16} /> Gift inventory is reserved when a member requests a gift and restored if the request is cancelled.
          </div>
          {giftsQuery.isLoading ? <p className="text-sm text-muted-foreground">Loading gift catalog…</p> : giftsQuery.isError ? <p className="text-sm text-destructive">Gift catalog could not be loaded.</p> : (
            <div className="grid gap-3 xl:grid-cols-2">
              {gifts.map((gift) => <GiftEditor key={gift.id} gift={gift} onSave={saveGift} saving={updateGift.isPending} />)}
            </div>
          )}
          <section className="space-y-3">
            <h2 className="text-xl font-black">Member gift requests</h2>
            {claimsQuery.isLoading ? <p className="text-sm text-muted-foreground">Loading gift requests…</p> : claimsQuery.isError ? <p className="text-sm text-destructive">Gift requests could not be loaded.</p> : claims.length ? (
              <div className="space-y-2">
                {claims.map((claim) => (
                  <article key={claim.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4" data-testid={`row-gift-claim-${claim.id}`}>
                    <div>
                      <h3 className="font-bold">{claim.giftName} · {claim.memberName}</h3>
                      <p className="mt-1 text-xs text-muted-foreground">{claim.branchName || "Branch not selected"} · {claim.milestoneCount} referrals · {inr(claim.costInr)} · {statusLabel(claim.status)}</p>
                      {claim.note ? <p className="mt-1 text-xs text-muted-foreground">{claim.note}</p> : null}
                    </div>
                    <div className="flex gap-2">
                      {claim.status === "requested" ? <button type="button" onClick={() => void changeClaim(claim.id, "ready")} className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground">Ready for pickup</button> : null}
                      {claim.status === "ready" ? <button type="button" onClick={() => void changeClaim(claim.id, "collected")} className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground">Mark collected</button> : null}
                      {claim.status === "requested" || claim.status === "ready" ? <button type="button" onClick={() => void changeClaim(claim.id, "cancel")} className="rounded-lg border border-destructive/40 px-3 py-2 text-xs font-bold text-destructive">Cancel request</button> : null}
                    </div>
                  </article>
                ))}
              </div>
            ) : <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No member gift requests yet.</div>}
          </section>
        </section>
      ) : null}

      {tab === "adjustments" ? (
        <section className="space-y-5">
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="mb-4 flex items-center gap-2">
              <ShieldCheck className="text-lime-600" size={18} />
              <div>
                <h2 className="font-bold">Request a points adjustment</h2>
                <p className="text-xs text-muted-foreground">A different administrator must approve or reject it.</p>
              </div>
            </div>
            <form onSubmit={(event) => void submitAdjustment(event)} className="grid gap-3 md:grid-cols-4" data-testid="form-iconic-rewards-adjustment">
              <label className="text-xs font-medium text-muted-foreground">Member user ID<input className={inputClass} type="number" min={1} step={1} required value={adjustmentForm.userId} onChange={(event) => setAdjustmentForm((form) => ({ ...form, userId: event.target.value }))} data-testid="input-adjustment-user-id" /></label>
              <label className="text-xs font-medium text-muted-foreground">Points change (+/-)<input className={inputClass} type="number" min={-100000} max={100000} step={1} required value={adjustmentForm.pointsDelta} onChange={(event) => setAdjustmentForm((form) => ({ ...form, pointsDelta: event.target.value }))} data-testid="input-adjustment-points" /></label>
              <label className="text-xs font-medium text-muted-foreground md:col-span-2">Reason<textarea className={inputClass} minLength={8} maxLength={500} required value={adjustmentForm.reason} onChange={(event) => setAdjustmentForm((form) => ({ ...form, reason: event.target.value }))} data-testid="input-adjustment-reason" /></label>
              <button type="submit" disabled={requestAdjustment.isPending} className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50 md:col-start-4" data-testid="button-request-adjustment">{requestAdjustment.isPending ? "Submitting…" : "Submit for approval"}</button>
            </form>
          </div>
          {adjustmentsQuery.isLoading ? <p className="text-sm text-muted-foreground">Loading adjustments…</p> : adjustmentsQuery.isError ? <p className="text-sm text-destructive">Adjustments could not be loaded.</p> : adjustments.length ? (
            <div className="space-y-2">
              {adjustments.map((adjustment) => (
                <article key={adjustment.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4" data-testid={`row-adjustment-${adjustment.id}`}>
                  <div>
                    <h3 className="font-bold">{adjustment.memberName} · {adjustment.pointsDelta > 0 ? "+" : ""}{adjustment.pointsDelta} points</h3>
                    <p className="mt-1 text-xs text-muted-foreground">{adjustment.reason}</p>
                    <p className="mt-1 text-[11px] text-muted-foreground">Requested by admin #{adjustment.requestedByAdminId} · {new Date(adjustment.createdAt).toLocaleString("en-IN")}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold">{adjustment.status}</span>
                    {adjustment.status === "pending" ? (
                      <>
                        <button type="button" onClick={() => void decideAdjustment.mutateAsync({ adjustmentId: adjustment.id, data: { approve: true } }).then(invalidateRewards).catch((error) => setActionError(error instanceof Error ? error.message : "Could not approve adjustment."))} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white">Approve</button>
                        <button type="button" onClick={() => void decideAdjustment.mutateAsync({ adjustmentId: adjustment.id, data: { approve: false } }).then(invalidateRewards).catch((error) => setActionError(error instanceof Error ? error.message : "Could not reject adjustment."))} className="rounded-lg border border-border px-3 py-2 text-xs font-bold">Reject</button>
                      </>
                    ) : adjustment.approvedByAdminId ? <span className="text-xs text-muted-foreground">Reviewed by admin #{adjustment.approvedByAdminId}</span> : null}
                  </div>
                </article>
              ))}
            </div>
          ) : <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No adjustment requests.</div>}
        </section>
      ) : null}
    </div>
  );
}

function actionLabel(action: "verify" | "flag" | "clear") {
  return action === "verify" ? "Verify" : action === "flag" ? "Flag" : "Clear";
}

export default function AdminIconicRewards() {
  return <IconicRewardsContent />;
}
