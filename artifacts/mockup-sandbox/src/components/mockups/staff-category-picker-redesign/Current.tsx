import "./_group.css";
import { UserPlus } from "lucide-react";

const staffCategories = [
  ["sales_experts", "Sales experts"],
  ["maintenance", "Maintenance"],
  ["technicians", "Technicians"],
  ["pt_trainer", "PT Trainer"],
  ["general_trainer", "General trainer"],
  ["self_experts", "Self experts"],
];

export function Current() {
  return (
    <div className="theme-portal flex min-h-screen items-center justify-center bg-background p-5">
      <section className="w-full max-w-xl rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <UserPlus className="h-5 w-5 text-primary" />
          <h1 className="text-lg font-bold text-foreground">Create Staff Member</h1>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {[
            { label: "Name", placeholder: "Ananya Sharma" },
            { label: "Email", placeholder: "staff@iconicfitnessindia.com" },
            { label: "Username", placeholder: "e.g. trainer.ananya", optional: true },
            { label: "Initial Password", placeholder: "At least 6 characters" },
          ].map((field) => (
            <label
              key={field.label}
              className="block text-xs font-medium uppercase tracking-wide text-foreground"
            >
              {field.label}{" "}
              {field.optional && (
                <span className="normal-case text-muted-foreground">(optional)</span>
              )}
              <input
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-black placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-primary/40"
                placeholder={field.placeholder}
              />
            </label>
          ))}

          <div className="space-y-1.5 sm:col-span-2">
            <label
              htmlFor="current-staff-category"
              className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground"
            >
              Staff category <span className="normal-case text-red-500">(required)</span>
            </label>
            <select
              id="current-staff-category"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-black outline-none focus:ring-2 focus:ring-primary/40"
              defaultValue=""
              required
            >
              <option value="">Select category</option>
              {staffCategories.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              Category sets the staff dashboard; permissions remain separate access controls.
            </p>
          </div>

          <label className="space-y-1.5 text-sm font-medium text-foreground sm:col-span-2">
            Branch <span className="text-red-500">(required)</span>
            <select className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-black outline-none focus:ring-2 focus:ring-primary/40" defaultValue="" required>
              <option value="">Select branch</option>
              <option value="north">Northstar Fitness · Indiranagar</option>
            </select>
          </label>
        </div>
      </section>
    </div>
  );
}
