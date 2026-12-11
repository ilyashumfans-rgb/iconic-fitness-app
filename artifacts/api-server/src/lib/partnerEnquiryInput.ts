import { z } from "zod";

export function validEnquiryDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const partnerEnquiryInput = z.object({
  requestId: z.string().uuid(),
  duplicateConfirmed: z.boolean().optional(),
  gymId: z.number().int().positive().safe(),
  name: z.string().trim().min(2).max(120),
  countryCode: z.string().regex(/^\+[1-9]\d{0,3}$/),
  phone: z.string().trim().regex(/^[0-9 ()-]+$/)
    .transform((value) => value.replace(/\D/g, ""))
    .pipe(z.string().min(7).max(15)),
  email: z.union([z.literal(""), z.string().trim().email().max(254)]),
  gender: z.enum(["male", "female"]),
  locality: z.string().trim().max(200),
  enquiryDate: z.string().refine(validEnquiryDate, "Choose a valid enquiry date"),
  serviceName: z.enum(["Membership", "Personal Training", "Group Classes", "Other"]),
  source: z.string().trim().min(1).max(100),
  enquiryType: z.enum(["Walk-in", "Phone", "Online", "Referral"]),
  trialType: z.enum(["none", "appointment", "class", "session"]),
  assignee: z.string().regex(/^(owner|staff:[1-9]\d*)$/).nullable(),
  followUpAt: z.string().datetime({ offset: true }).nullable(),
  callTag: z.enum(["cold", "warm", "hot"]).nullable(),
  message: z.string().trim().max(250),
}).strict().superRefine((value, ctx) => {
  if (value.countryCode === "+91" && value.phone.length !== 10) {
    ctx.addIssue({ code: "custom", path: ["phone"], message: "Enter a 10-digit Indian contact number" });
  }
  if (value.countryCode.slice(1).length + value.phone.length > 15) {
    ctx.addIssue({ code: "custom", path: ["phone"], message: "Contact number is too long with its country code" });
  }
  if (value.followUpAt && !value.assignee) {
    ctx.addIssue({ code: "custom", path: ["assignee"], message: "Choose staff for the follow-up" });
  }
});
