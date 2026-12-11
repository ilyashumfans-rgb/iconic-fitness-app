import { useMemo } from "react";

export type MembershipBranchOption = {
  id: number;
  name: string;
  area?: string | null;
};

export function MembershipVisibilityFields({
  branches,
  showOnline,
  crmGymIds,
  onShowOnlineChange,
  onCrmGymIdsChange,
  theme,
}: {
  branches: MembershipBranchOption[];
  showOnline: boolean;
  crmGymIds: number[];
  onShowOnlineChange: (value: boolean) => void;
  onCrmGymIdsChange: (value: number[]) => void;
  theme: "dark" | "light";
}) {
  const selected = useMemo(() => new Set(crmGymIds), [crmGymIds]);
  const textClass = theme === "dark" ? "text-slate-200" : "text-slate-800";
  const mutedClass = theme === "dark" ? "text-slate-400" : "text-slate-500";
  const listClass =
    theme === "dark"
      ? "border-slate-700 bg-slate-900/70"
      : "border-slate-200 bg-slate-50";
  const rowClass =
    theme === "dark"
      ? "border-slate-800 text-slate-300"
      : "border-slate-200 text-slate-700";

  const toggleBranch = (id: number) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onCrmGymIdsChange([...next]);
  };

  return (
    <section className="space-y-4 border-t border-current/10 pt-4">
      <label className={`flex items-start gap-2 text-sm ${textClass}`}>
        <input
          type="checkbox"
          checked={showOnline}
          onChange={(event) => onShowOnlineChange(event.target.checked)}
          className="mt-0.5 h-4 w-4 accent-lime-500"
        />
        <span>
          <span className="block font-medium">Show Online</span>
          <span className={`block text-xs ${mutedClass}`}>
            Show this plan on the website and mobile app.
          </span>
        </span>
      </label>

      <div>
        <div className={`text-sm font-medium ${textClass}`}>
          CRM Branch Membership Plan
        </div>
        <p className={`mt-1 text-xs ${mutedClass}`}>
          Select the branch CRMs that can see and bill this plan.
        </p>
        {branches.length === 0 ? (
          <p className={`mt-3 text-xs ${mutedClass}`}>No branches are available.</p>
        ) : (
          <div className={`mt-3 max-h-56 overflow-y-auto rounded-lg border ${listClass}`}>
            <div className={`sticky top-0 flex justify-end border-b px-3 py-2 ${listClass}`}>
              <button
                type="button"
                onClick={() =>
                  onCrmGymIdsChange(
                    selected.size === branches.length
                      ? []
                      : branches.map((branch) => branch.id),
                  )
                }
                className={`text-xs font-medium ${theme === "dark" ? "text-lime-300" : "text-lime-700"}`}
              >
                {selected.size === branches.length ? "Clear all" : "Select all"}
              </button>
            </div>
            {branches.map((branch) => (
              <label
                key={branch.id}
                className={`flex cursor-pointer items-center gap-2 border-b px-3 py-2 text-sm last:border-b-0 ${rowClass}`}
              >
                <input
                  type="checkbox"
                  checked={selected.has(branch.id)}
                  onChange={() => toggleBranch(branch.id)}
                  className="h-4 w-4 accent-lime-500"
                />
                <span>
                  {branch.name}
                  {branch.area ? <span className={`ml-1 ${mutedClass}`}>· {branch.area}</span> : null}
                </span>
              </label>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
