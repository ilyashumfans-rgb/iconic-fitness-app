import {
  Activity,
  BriefcaseBusiness,
  Dumbbell,
  Settings2,
  UsersRound,
  Wrench,
} from "lucide-react";

export type StaffCategory =
  | "club_manager"
  | "assistant_club_manager"
  | "sales_experts"
  | "fitness_manager"
  | "member_coordinator"
  | "maintenance"
  | "technicians"
  | "pt_trainer"
  | "general_trainer"
  | "self_experts"
  | "finance"
  | "hr"
  | "dietician"
  | "physiotherapist";

export const STAFF_CATEGORIES: {
  value: StaffCategory;
  label: string;
  icon: typeof Activity;
}[] = [
  { value: "club_manager", label: "CM — Club Manager", icon: BriefcaseBusiness },
  { value: "assistant_club_manager", label: "ACM — Assistant Club Manager", icon: BriefcaseBusiness },
  { value: "sales_experts", label: "SM — Sales Manager", icon: BriefcaseBusiness },
  { value: "fitness_manager", label: "FM — Fitness Manager", icon: Activity },
  { value: "member_coordinator", label: "MC — Member Coordinator", icon: UsersRound },
  { value: "pt_trainer", label: "PT — Personal Trainer", icon: Dumbbell },
  { value: "self_experts", label: "GT/PT — General Trainer / Personal Trainer", icon: Dumbbell },
  { value: "general_trainer", label: "GT — General Trainer", icon: UsersRound },
  { value: "finance", label: "Finance", icon: BriefcaseBusiness },
  { value: "technicians", label: "Technicians", icon: Settings2 },
  { value: "maintenance", label: "Housekeeping", icon: Wrench },
  { value: "hr", label: "HR", icon: UsersRound },
  { value: "dietician", label: "Dietician", icon: Activity },
  { value: "physiotherapist", label: "Physiotherapist", icon: Activity },
];

export function staffCategoryLabel(category: StaffCategory | null): string {
  return STAFF_CATEGORIES.find((option) => option.value === category)?.label ?? "Unassigned";
}

export function staffCategoryCode(category: StaffCategory | null): string | null {
  if (!category) return null;
  const label = staffCategoryLabel(category);
  const code = label.split(" — ")[0]?.trim();
  if (code && code !== label) return code;
  return label.match(/[A-Za-z0-9]+/g)?.map((word) => word[0]).join("").toUpperCase() || null;
}
