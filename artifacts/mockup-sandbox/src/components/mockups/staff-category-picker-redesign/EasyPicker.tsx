import { useState } from "react";
import {
  Activity,
  BriefcaseBusiness,
  Building2,
  Check,
  ChevronDown,
  Dumbbell,
  Settings2,
  UserPlus,
  UsersRound,
  Wrench,
} from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { RadioGroup } from "@/components/ui/radio-group";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import "./_group.css";

const staffCategories = [
  { value: "sales_experts", label: "Sales experts", icon: BriefcaseBusiness },
  { value: "maintenance", label: "Maintenance", icon: Wrench },
  { value: "technicians", label: "Technicians", icon: Settings2 },
  { value: "pt_trainer", label: "PT Trainer", icon: Dumbbell },
  { value: "general_trainer", label: "General trainer", icon: UsersRound },
  { value: "self_experts", label: "Self experts", icon: Activity },
];

export function EasyPicker() {
  const [selected, setSelected] = useState("");
  const [open, setOpen] = useState(true);
  const selectedCategory = staffCategories.find((category) => category.value === selected);

  return (
    <div className="theme-portal flex min-h-screen items-start justify-center bg-background p-5 pt-10">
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

          <div className="space-y-2 sm:col-span-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Staff category <span className="normal-case text-red-500">(required)</span>
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Choose one category to set this staff member’s dashboard.
              </p>
            </div>
            <Popover open={open} onOpenChange={setOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={`Staff category: ${selectedCategory?.label ?? "No category selected"}, required`}
                  aria-haspopup="dialog"
                  aria-expanded={open}
                  className="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border border-input bg-background px-3.5 py-2.5 text-left outline-none transition hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary/35"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      {selectedCategory ? (
                        <selectedCategory.icon className="h-4 w-4" />
                      ) : (
                        <Building2 className="h-4 w-4" />
                      )}
                    </span>
                    <span className="truncate text-sm font-semibold text-foreground">
                      {selectedCategory?.label ?? "Select a staff category"}
                    </span>
                  </span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                side="bottom"
                sideOffset={8}
                className="max-h-[var(--radix-popover-content-available-height)] w-[min(26rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-popover p-4 text-popover-foreground shadow-xl"
              >
                <div className="mb-3">
                  <p className="text-sm font-bold text-foreground">Choose a staff category</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Select one of the six categories.
                  </p>
                </div>
                <RadioGroup
                  aria-label="Staff category"
                  value={selected}
                  onValueChange={(value) => {
                    setSelected(value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") setOpen(false);
                  }}
                  className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                >
                  {staffCategories.map((category) => {
                    const Icon = category.icon;
                    return (
                      <RadioGroupPrimitive.Item
                        key={category.value}
                        value={category.value}
                        aria-label={category.label}
                        onClick={() => setOpen(false)}
                        className="group flex h-auto min-h-14 w-full items-center justify-start gap-3 rounded-xl border border-border bg-card px-3 py-2.5 text-left shadow-none transition hover:border-primary/50 hover:bg-primary/5 focus-visible:ring-2 focus-visible:ring-primary/40 data-[state=checked]:border-primary data-[state=checked]:bg-primary/10"
                      >
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-primary">
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className="min-w-0 flex-1 text-sm font-semibold text-foreground">
                          {category.label}
                        </span>
                        <span className="sr-only">
                          {selected === category.value ? "Selected" : ""}
                        </span>
                        {selected === category.value && (
                          <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                        )}
                      </RadioGroupPrimitive.Item>
                    );
                  })}
                </RadioGroup>
              </PopoverContent>
            </Popover>
            {selected && (
              <p className="flex items-center gap-1.5 text-xs font-medium text-primary" role="status">
                <Check className="h-3.5 w-3.5" />
                {selectedCategory?.label} selected
              </p>
            )}
            {!selected && <p className="text-xs text-red-600">A category is required.</p>}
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
