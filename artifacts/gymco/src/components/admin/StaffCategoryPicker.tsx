import { useState } from "react";
import {
  BriefcaseBusiness,
  Check,
  ChevronDown,
  CircleMinus,
} from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { RadioGroup } from "@/components/ui/radio-group";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { STAFF_CATEGORIES, type StaffCategory } from "./staffCategoryOptions";

const UNASSIGNED_VALUE = "__unassigned";

export function StaffCategoryPicker({
  id,
  value,
  onChange,
  required = false,
  error,
  helperText,
  ariaLabel,
  disabled = false,
}: {
  id: string;
  value: StaffCategory | "";
  onChange: (value: StaffCategory | "") => void;
  required?: boolean;
  error?: string | null;
  helperText?: string;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selectedCategory = STAFF_CATEGORIES.find(
    (category) => category.value === value,
  );
  const selectionValue = value || (required ? "" : UNASSIGNED_VALUE);
  const errorId = `${id}-error`;
  const helperId = `${id}-helper`;
  const currentValueLabel =
    selectedCategory?.label ??
    (required ? "No category selected" : "Unassigned category");
  const triggerLabel = ariaLabel
    ? `${ariaLabel}: ${currentValueLabel}`
    : `Staff category: ${currentValueLabel}${required ? ", required" : ""}`;

  const selectValue = (nextValue: string) => {
    if (nextValue === UNASSIGNED_VALUE) {
      onChange("");
    } else if (
      STAFF_CATEGORIES.some((category) => category.value === nextValue)
    ) {
      onChange(nextValue as StaffCategory);
    }
  };

  return (
    <div className="staff-category-picker w-full">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            id={`${id}-trigger`}
            type="button"
            disabled={disabled}
            aria-label={triggerLabel}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-invalid={Boolean(error)}
            aria-describedby={
              [helperText ? helperId : null, error ? errorId : null]
                .filter(Boolean)
                .join(" ") || undefined
            }
            data-testid={`button-${id}-category`}
            className={`flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border bg-background px-3.5 py-2.5 text-left outline-none transition-colors hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary/35 disabled:cursor-not-allowed disabled:opacity-60 ${
              error ? "border-destructive" : "border-input"
            }`}
          >
            <span className="flex min-w-0 items-center gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                {selectedCategory ? (
                  <selectedCategory.icon className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <BriefcaseBusiness className="h-4 w-4" aria-hidden="true" />
                )}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-foreground">
                  {selectedCategory?.label ??
                    (required ? "Choose a staff category" : "Unassigned category")}
                </span>
                {!selectedCategory && required && (
                  <span className="block text-xs text-muted-foreground">
                    Select one of six categories
                  </span>
                )}
              </span>
            </span>
            <ChevronDown
              aria-hidden="true"
              className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${
                open ? "rotate-180" : ""
              }`}
            />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          side="bottom"
          sideOffset={8}
          className="z-[100] max-h-[var(--radix-popover-content-available-height)] w-[min(27rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-popover p-4 text-popover-foreground shadow-xl"
        >
          <div className="mb-3">
            <p className="text-sm font-bold text-foreground">
              Choose a staff category
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              This selects the staff member’s dashboard.
            </p>
          </div>
          <RadioGroup
            aria-label="Staff category"
            aria-required={required}
            value={selectionValue}
            onValueChange={selectValue}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") setOpen(false);
            }}
            className="grid grid-cols-1 gap-2 sm:grid-cols-2"
          >
            {STAFF_CATEGORIES.map((category) => {
              const Icon = category.icon;
              const isSelected = value === category.value;
              return (
                <RadioGroupPrimitive.Item
                  key={category.value}
                  value={category.value}
                  aria-label={category.label}
                  data-testid={`option-staff-category-${category.value}`}
                  onClick={() => setOpen(false)}
                  className={`flex aspect-auto h-auto min-h-14 w-full items-center justify-start gap-3 rounded-xl border px-3 py-2.5 text-left shadow-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 ${
                    isSelected
                      ? "border-primary bg-primary/10"
                      : "border-border bg-card hover:border-primary/50 hover:bg-primary/5"
                  }`}
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-primary">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1 text-sm font-semibold text-foreground">
                    {category.label}
                  </span>
                  {isSelected && (
                    <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  )}
                </RadioGroupPrimitive.Item>
              );
            })}
            {!required && (
              <RadioGroupPrimitive.Item
                value={UNASSIGNED_VALUE}
                aria-label="Unassigned category"
                data-testid="option-staff-category-unassigned"
                onClick={() => setOpen(false)}
                className={`flex aspect-auto h-auto min-h-14 w-full items-center justify-start gap-3 rounded-xl border px-3 py-2.5 text-left shadow-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 ${
                  !value
                    ? "border-primary bg-primary/10"
                    : "border-border bg-card hover:border-primary/50 hover:bg-primary/5"
                }`}
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  <CircleMinus className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1 text-sm font-semibold text-foreground">
                  Unassigned category
                </span>
                {!value && (
                  <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                )}
              </RadioGroupPrimitive.Item>
            )}
          </RadioGroup>
        </PopoverContent>
      </Popover>
      {helperText && (
        <p id={helperId} className="mt-1.5 text-xs text-muted-foreground">
          {helperText}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="mt-1.5 text-xs font-medium text-destructive">
          {error}
        </p>
      )}
      {value && (
        <p className="sr-only" aria-live="polite">
          <Check className="inline h-3 w-3" aria-hidden="true" />
          {selectedCategory?.label} selected
        </p>
      )}
    </div>
  );
}
