import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { partnerApi } from "@/lib/partnerApi";
import { PackageBookingsTable } from "@/components/PackageBookingsTable";

/** Local purchases do not require a YoActiv branch mapping. */
export function PartnerMembershipPurchases({ search = "", accountKey }: { search?: string; accountKey: string }) {
  const purchases = useQuery({
    queryKey: ["partner", accountKey, "member-purchases"],
    queryFn: () => partnerApi.packageBookings.list(),
    gcTime: 0,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: 30_000,
  });
  const term = search.trim().toLowerCase();
  const rows = (purchases.data ?? []).filter((row) =>
    !term || [row.memberName, row.mobile, row.packageName, row.gymName, String(row.id)]
      .some((value) => value.toLowerCase().includes(term)),
  );

  return (
    <section className="space-y-3" aria-labelledby="local-membership-purchases-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="local-membership-purchases-title" className="text-base font-semibold">
            Membership purchases
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Website and branch purchases for your gyms. No YoActiv connection is required.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void purchases.refetch()}
          disabled={purchases.isFetching}
          className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm disabled:opacity-50"
          data-testid="button-refresh-membership-purchases"
        >
          <RefreshCw className="h-4 w-4" /> Refresh purchases
        </button>
      </div>
      {purchases.isPending ? (
        <p className="text-sm text-muted-foreground" role="status">Loading membership purchases…</p>
      ) : purchases.isError ? (
        <p className="text-sm text-destructive" role="alert">
          Membership purchases could not load. Use Refresh purchases to try again.
        </p>
      ) : (
        <>
          {rows.some((row) => row.status !== "paid") && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Pending or failed payments are not confirmed memberships. If money was deducted,
              the branch must verify the gateway transaction before treating it as paid.
            </p>
          )}
          {term && !rows.length ? (
            <p className="text-sm text-muted-foreground">No membership purchases match your search.</p>
          ) : (
            <PackageBookingsTable rows={rows} />
          )}
        </>
      )}
    </section>
  );
}
