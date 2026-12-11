export interface AdminMembershipPlanSource {
  id: number;
  name: string;
  tagline: string;
  billingPeriod: string;
  priceInr: number;
  originalPriceInr: number;
  gymsIncluded: number;
  classesPerMonth: number;
  perks: string[];
  badge: string;
  popular: boolean;
}

export interface ElectronicCityCheckoutPlan {
  id: string;
  name: string;
  serviceName: string;
  description: string;
  durationDays: number;
  amountInr: number;
  originalPriceInr: number;
  badge: string;
  popular: boolean;
}

const BILLING_PERIODS: Record<string, { label: string; days: number }> = {
  monthly: { label: "Monthly", days: 30 },
  quarterly: { label: "Quarterly", days: 90 },
  half_yearly: { label: "Half-Yearly", days: 180 },
  yearly: { label: "Yearly", days: 365 },
  annual: { label: "Annual", days: 365 },
};

export function electronicCityAdminPlanId(id: number): string {
  return `admin-${id}`;
}

export function parseElectronicCityAdminPlanId(planId: string): number | null {
  const match = /^admin-([1-9]\d*)$/.exec(planId);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) ? id : null;
}

export function adminMembershipDurationDays(
  name: string,
  tagline: string,
  billingPeriod: string,
): number {
  const text = `${name} ${tagline}`;
  const daysMatch = text.match(/\b(\d+)\s*days?\b/i);
  if (daysMatch) {
    const days = Number(daysMatch[1]);
    if (Number.isSafeInteger(days) && days > 0) return days;
  }
  if (/\bone\s+day\b|\bdaily\b/i.test(text)) return 1;

  const monthsMatch = text.match(/\b(\d+)\s*months?\b/i);
  if (monthsMatch) {
    const months = Number(monthsMatch[1]);
    if (Number.isSafeInteger(months) && months > 0) {
      return months === 12 ? 365 : months * 30;
    }
  }

  return BILLING_PERIODS[billingPeriod]?.days ?? 30;
}

export function toElectronicCityCheckoutPlan(
  source: AdminMembershipPlanSource,
): ElectronicCityCheckoutPlan {
  const period = BILLING_PERIODS[source.billingPeriod];
  const description = source.perks.map((perk) => perk.trim()).find(Boolean) ?? "";

  return {
    id: electronicCityAdminPlanId(source.id),
    name: source.name.trim(),
    serviceName: period?.label ?? "Membership",
    description,
    durationDays: adminMembershipDurationDays(
      source.name,
      source.tagline,
      source.billingPeriod,
    ),
    amountInr: source.priceInr,
    originalPriceInr: source.originalPriceInr,
    badge: source.badge.trim(),
    popular: source.popular,
  };
}
