import { Router, type IRouter, type Request } from "express";
import { randomUUID } from "node:crypto";
import { clerkClient } from "@clerk/express";
import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import {
  db,
  manualInvoicesTable,
  usersTable,
  type ManualInvoice,
} from "@workspace/db";
import {
  CreateManualInvoiceBody,
  DeliverManualInvoiceBody,
  DeliverManualInvoiceParams,
  DeliverManualInvoiceResponse,
  InviteManualInvoiceCustomerBody,
  InviteManualInvoiceCustomerResponse,
  ListManualInvoicesResponse,
  SearchManualInvoiceCustomersQueryParams,
  SearchManualInvoiceCustomersResponse,
  UpdateManualInvoicePaymentBody,
  UpdateManualInvoicePaymentParams,
  UpdateManualInvoicePaymentResponse,
} from "@workspace/api-zod";
import { requireAdmin } from "../lib/adminAuth";
import {
  deliverManualInvoiceChannel,
} from "../lib/manualInvoiceDelivery";
import { calculateManualInvoiceTotals } from "../lib/manualInvoiceMath";

const router: IRouter = Router();
const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const validPhone = /^\+?[0-9()\s.-]{7,40}$/;

function appSignupRedirectUrl(req: Request): string | undefined {
  const host = req.get("host");
  if (!host) return undefined;
  const fallbackOrigin = `${req.protocol}://${host}`;
  const requestedOrigin = req.get("origin");
  try {
    const origin = requestedOrigin ? new URL(requestedOrigin) : new URL(fallbackOrigin);
    return new URL("/sign-up", origin.host === host ? origin : fallbackOrigin).toString();
  } catch {
    return new URL("/sign-up", fallbackOrigin).toString();
  }
}

function serializeInvoice(invoice: ManualInvoice) {
  return {
    ...invoice,
    paidAt: invoice.paidAt?.toISOString() ?? null,
    emailSentAt: invoice.emailSentAt?.toISOString() ?? null,
    whatsappSentAt: invoice.whatsappSentAt?.toISOString() ?? null,
    createdAt: invoice.createdAt.toISOString(),
  };
}

async function readInvoice(id: number): Promise<ManualInvoice | undefined> {
  const [invoice] = await db
    .select()
    .from(manualInvoicesTable)
    .where(eq(manualInvoicesTable.id, id))
    .limit(1);
  return invoice;
}

router.get(
  "/admin/manual-invoices/customers",
  requireAdmin,
  async (req, res): Promise<void> => {
    const parsed = SearchManualInvoiceCustomersQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: "Customer search is invalid." });
      return;
    }
    const query = parsed.data.q?.trim() ?? "";
    const escapedQuery = query.replace(/[\\%_]/g, "\\$&");
    const pattern = `%${escapedQuery}%`;
    const matching = query
      ? or(
          ilike(usersTable.name, pattern),
          ilike(usersTable.email, pattern),
          ilike(usersTable.mobile, pattern),
        )
      : undefined;
    const rows = await db
      .select({
        id: usersTable.id,
        name: usersTable.name,
        email: usersTable.email,
        mobile: usersTable.mobile,
        clerkLinked: sql<boolean>`${usersTable.clerkUserId} IS NOT NULL`,
      })
      .from(usersTable)
      .where(matching)
      .orderBy(
        ...(query
          ? [asc(usersTable.name), asc(usersTable.id)]
          : [desc(usersTable.joinedAt), desc(usersTable.id)]),
      )
      .limit(query ? 20 : 10);
    res.json(SearchManualInvoiceCustomersResponse.parse(rows));
  },
);

router.post(
  "/admin/manual-invoices/customers/invite",
  requireAdmin,
  async (req, res): Promise<void> => {
    const parsed = InviteManualInvoiceCustomerBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Enter a valid customer email." });
      return;
    }

    const email = parsed.data.email.trim().toLowerCase();
    const localMatches = await db
      .select({
        clerkUserId: usersTable.clerkUserId,
      })
      .from(usersTable)
      .where(sql`lower(btrim(${usersTable.email})) = ${email}`)
      .limit(3);
    if (localMatches.some((member) => member.clerkUserId)) {
      res.status(409).json({
        error: "An app account already uses this email. Select that customer instead.",
      });
      return;
    }
    if (localMatches.length > 1) {
      res.status(409).json({
        error: "Several member profiles use this email. Resolve the duplicate profiles before inviting.",
      });
      return;
    }

    try {
      const [existingUser, pendingInvitations] = await Promise.all([
        clerkClient.users.getUserList({ emailAddress: [email], limit: 10 }),
        clerkClient.invitations.getInvitationList({
          query: email,
          status: "pending",
          limit: 10,
        }),
      ]);
      if (
        existingUser.data.some((user) =>
          user.emailAddresses.some(
            (address) => address.emailAddress.trim().toLowerCase() === email,
          ),
        )
      ) {
        res.status(409).json({
          error: "An app account already uses this email. Select that customer instead.",
        });
        return;
      }
      if (
        pendingInvitations.data.some(
          (invitation) => invitation.emailAddress.trim().toLowerCase() === email,
        )
      ) {
        res.status(409).json({
          error: "An account invitation is already pending for this email.",
        });
        return;
      }

      const redirectUrl = appSignupRedirectUrl(req);
      await clerkClient.invitations.createInvitation({
        emailAddress: email,
        notify: true,
        ...(redirectUrl ? { redirectUrl } : {}),
      });
    } catch (error) {
      const status = (error as { status?: unknown })?.status;
      if (status === 409 || status === 422) {
        res.status(409).json({
          error: "An app account or invitation already exists for this email.",
        });
        return;
      }
      req.log?.error(
        { status: typeof status === "number" ? status : undefined },
        "Could not send an app account invitation",
      );
      res.status(503).json({
        error: "Could not send the account invitation. Please try again later.",
      });
      return;
    }

    res.json(
      InviteManualInvoiceCustomerResponse.parse({ status: "sent", email }),
    );
  },
);

router.get("/admin/manual-invoices", requireAdmin, async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(manualInvoicesTable)
    .orderBy(desc(manualInvoicesTable.createdAt), desc(manualInvoicesTable.id))
    .limit(300);
  res.json(ListManualInvoicesResponse.parse(rows.map(serializeInvoice)));
});

router.post("/admin/manual-invoices", requireAdmin, async (req, res): Promise<void> => {
  const parsed = CreateManualInvoiceBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const input = parsed.data;
  const email = input.customerEmail?.trim() ?? "";
  const phone = input.customerPhone?.trim() ?? "";
  if (input.sendEmail && (!email || !validEmail.test(email))) {
    res.status(400).json({ error: "Enter a valid customer email to send the invoice." });
    return;
  }
  if (input.sendWhatsapp) {
    if (!input.whatsappConsent) {
      res.status(400).json({ error: "Confirm customer WhatsApp consent before sending." });
      return;
    }
    if (input.paymentStatus !== "paid") {
      res.status(400).json({ error: "WhatsApp payment confirmation is only available for paid invoices." });
      return;
    }
    if (!phone || !validPhone.test(phone)) {
      res.status(400).json({ error: "Enter a valid phone number for WhatsApp delivery." });
      return;
    }
  }

  let totals: ReturnType<typeof calculateManualInvoiceTotals>;
  try {
    totals = calculateManualInvoiceTotals({
      items: input.items,
      cgstRate: input.cgstRate,
      sgstRate: input.sgstRate,
      shippingInr: input.shippingInr,
      discountInr: input.discountInr,
    });
  } catch (error) {
    res.status(400).json({
      error: error instanceof Error ? error.message : "Invoice total is invalid.",
    });
    return;
  }

  const issued = new Date();
  const dateStamp = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(issued).replaceAll("-", "");
  const invoiceNumber = `IF-${dateStamp}-${randomUUID().slice(0, 8).toUpperCase()}`;
  const [invoice] = await db
    .insert(manualInvoicesTable)
    .values({
      invoiceNumber,
      customerName: input.customerName.trim(),
      customerEmail: email,
      customerPhone: phone,
      billingAddress: input.billingAddress?.trim() ?? "",
      items: input.items,
      subtotalInr: totals.subtotalInr,
      cgstRate: input.cgstRate,
      sgstRate: input.sgstRate,
      cgstInr: totals.cgstInr,
      sgstInr: totals.sgstInr,
      shippingInr: input.shippingInr,
      discountInr: input.discountInr,
      totalInr: totals.totalInr,
      paymentStatus: input.paymentStatus,
      paymentMethod: input.paymentMethod.trim(),
      paymentReference: input.paymentReference?.trim() ?? "",
      paidAt: input.paymentStatus === "paid" ? issued : null,
      whatsappConsent: input.whatsappConsent,
    })
    .returning();
  if (!invoice) {
    res.status(500).json({ error: "Invoice could not be saved." });
    return;
  }

  const channels = [
    ...(input.sendEmail ? (["email"] as const) : []),
    ...(input.sendWhatsapp ? (["whatsapp"] as const) : []),
  ];
  await Promise.all(
    channels.map((channel) => deliverManualInvoiceChannel(invoice.id, channel)),
  );
  const saved = await readInvoice(invoice.id);
  if (!saved) {
    res.status(500).json({ error: "Invoice was saved but could not be reloaded." });
    return;
  }
  const responseInvoice = ListManualInvoicesResponse.parse([
    serializeInvoice(saved),
  ])[0];
  res.status(201).json(responseInvoice);
});

router.post(
  "/admin/manual-invoices/:id/deliver",
  requireAdmin,
  async (req, res): Promise<void> => {
    const params = DeliverManualInvoiceParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = DeliverManualInvoiceBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const invoice = await readInvoice(params.data.id);
    if (!invoice) {
      res.status(404).json({ error: "Invoice not found." });
      return;
    }
    if (
      body.data.channels.includes("whatsapp") &&
      (!invoice.whatsappConsent || invoice.paymentStatus !== "paid")
    ) {
      res.status(400).json({
        error: "WhatsApp payment confirmation requires consent and a paid invoice.",
      });
      return;
    }
    const alreadyDelivered = body.data.channels.find((channel) =>
      channel === "email"
        ? invoice.emailStatus === "sent"
        : invoice.whatsappStatus === "sent",
    );
    if (alreadyDelivered) {
      res.status(409).json({ error: `${alreadyDelivered} was already sent.` });
      return;
    }
    const currentlySending = body.data.channels.find((channel) =>
      channel === "email"
        ? invoice.emailStatus === "sending"
        : invoice.whatsappStatus === "sending",
    );
    if (currentlySending) {
      res.status(409).json({ error: `${currentlySending} delivery is already in progress.` });
      return;
    }
    await Promise.all(
      body.data.channels.map((channel) =>
        deliverManualInvoiceChannel(params.data.id, channel),
      ),
    );
    const updated = await readInvoice(params.data.id);
    if (!updated) {
      res.status(404).json({ error: "Invoice not found." });
      return;
    }
    res.json(DeliverManualInvoiceResponse.parse(serializeInvoice(updated)));
  },
);

router.patch(
  "/admin/manual-invoices/:id/payment",
  requireAdmin,
  async (req, res): Promise<void> => {
    const params = UpdateManualInvoicePaymentParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = UpdateManualInvoicePaymentBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const [updated] = await db
      .update(manualInvoicesTable)
      .set({
        paymentStatus: "paid",
        paymentMethod: body.data.paymentMethod.trim(),
        paymentReference: body.data.paymentReference.trim(),
        paidAt: new Date(),
      })
      .where(
        and(
          eq(manualInvoicesTable.id, params.data.id),
          eq(manualInvoicesTable.paymentStatus, "unpaid"),
        ),
      )
      .returning();
    if (updated) {
      res.json(
        UpdateManualInvoicePaymentResponse.parse(serializeInvoice(updated)),
      );
      return;
    }
    const invoice = await readInvoice(params.data.id);
    if (!invoice) {
      res.status(404).json({ error: "Invoice not found." });
      return;
    }
    res.status(409).json({ error: "Invoice is already paid." });
  },
);

export default router;
