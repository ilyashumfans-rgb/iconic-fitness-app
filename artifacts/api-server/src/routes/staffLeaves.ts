import { and, desc, eq } from "drizzle-orm";
import { Router, type IRouter, type Request, type Response } from "express";
import {
  db,
  staffLeaveRequestsTable,
  adminsTable,
} from "@workspace/db";
import {
  CreateStaffLeaveRequestBody,
  ListCentralPanelLeaveRequestsQueryParams,
  ListCentralPanelLeaveRequestsResponse,
  ListMyStaffLeaveRequestsResponse,
  ReviewCentralPanelLeaveRequestBody,
} from "@workspace/api-zod";
import { loadStaffOrUnauthorized, requireStaff } from "../lib/staffAuth";
import { notifyHrStaff, notifyStaff } from "./hrms";
import { requireAdminRole } from "../lib/adminAuth";
import {
  canRequestLeaveDate,
  isCalendarDate,
  normalizeReviewNote,
  type LeaveReviewDecision,
} from "../lib/staffLeavePolicy";

const router: IRouter = Router();

const adminRoleGuard = requireAdminRole(async (id) => {
  const [row] = await db
    .select({ role: adminsTable.role })
    .from(adminsTable)
    .where(eq(adminsTable.id, id))
    .limit(1);
  return row?.role;
});

const detailedSelect = {
  id: staffLeaveRequestsTable.id,
  staffId: staffLeaveRequestsTable.staffId,
  staffName: staffLeaveRequestsTable.staffName,
  staffCategory: staffLeaveRequestsTable.staffCategory,
  gymId: staffLeaveRequestsTable.gymId,
  gymName: staffLeaveRequestsTable.gymName,
  leaveDate: staffLeaveRequestsTable.leaveDate,
  reason: staffLeaveRequestsTable.reason,
  status: staffLeaveRequestsTable.status,
  reviewerNote: staffLeaveRequestsTable.reviewerNote,
  reviewedAt: staffLeaveRequestsTable.reviewedAt,
  createdAt: staffLeaveRequestsTable.createdAt,
};

async function detailedRequest(id: number) {
  const [request] = await db
    .select(detailedSelect)
    .from(staffLeaveRequestsTable)
    .where(eq(staffLeaveRequestsTable.id, id))
    .limit(1);
  return request;
}

function validateRequest(request: unknown) {
  const [validated] = ListMyStaffLeaveRequestsResponse.parse({ requests: [request] }).requests;
  return validated!;
}

router.get(
  "/staff/leaves/mine",
  requireStaff,
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    const requests = await db
      .select(detailedSelect)
      .from(staffLeaveRequestsTable)
      .where(eq(staffLeaveRequestsTable.staffId, staff.id))
      .orderBy(desc(staffLeaveRequestsTable.leaveDate), desc(staffLeaveRequestsTable.createdAt));
    res.json(ListMyStaffLeaveRequestsResponse.parse({ requests }));
  },
);

router.post(
  "/staff/leaves",
  requireStaff,
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    const parsed = CreateStaffLeaveRequestBody.safeParse(req.body);
    const rawLeaveDate = typeof req.body?.leaveDate === "string" ? req.body.leaveDate : "";
    if (!parsed.success || !isCalendarDate(rawLeaveDate)) {
      res.status(400).json({ error: "Choose a valid leave date and provide a reason." });
      return;
    }
    const leaveDate = rawLeaveDate;
    const reason = parsed.data.reason.trim();
    if (reason.length < 3) {
      res.status(400).json({ error: "Please explain the reason for leave in at least 3 characters." });
      return;
    }
    if (!canRequestLeaveDate(leaveDate)) {
      res.status(400).json({ error: "Leave date must be today or a future date." });
      return;
    }
    try {
      const [created] = await db
        .insert(staffLeaveRequestsTable)
        .values({
          staffId: staff.id,
          staffName: staff.name,
          staffCategory: staff.staffCategory,
          gymId: staff.gymId,
          gymName: staff.gymName,
          leaveDate,
          reason,
        })
        .returning({ id: staffLeaveRequestsTable.id });
      const request = created ? await detailedRequest(created.id) : undefined;
      if (!request) {
        res.status(500).json({ error: "Leave request could not be loaded after submission." });
        return;
      }
      void notifyHrStaff(
        staff.gymId, "hr.leave.manage", "Leave request needs approval",
        `${staff.name} requested leave on ${leaveDate}: ${reason}`, "/staff/hrms", `leave:${request.id}:requested`,
      ).catch((error) => req.log?.warn({ err: error }, "Leave request HR notification failed"));
      res.status(201).json({ request: validateRequest(request) });
    } catch (error) {
      const databaseError = error as { code?: string; cause?: { code?: string } };
      if (databaseError.code === "23505" || databaseError.cause?.code === "23505") {
        res.status(409).json({
          error: "A pending or approved leave request already exists for that date.",
        });
        return;
      }
      req.log?.error({ err: error, staffId: staff.id }, "Staff leave request creation failed");
      res.status(500).json({ error: "Leave request could not be submitted." });
    }
  },
);

router.get(
  "/admin/central-panel/leaves",
  adminRoleGuard,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = ListCentralPanelLeaveRequestsQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: "Choose a valid leave-request status filter." });
      return;
    }
    const requestedStatus = parsed.data.status;
    const requestsQuery = db
      .select(detailedSelect)
      .from(staffLeaveRequestsTable);
    const requests = await (requestedStatus === "all"
      ? requestsQuery
      : requestsQuery.where(eq(staffLeaveRequestsTable.status, requestedStatus)))
      .orderBy(desc(staffLeaveRequestsTable.createdAt), desc(staffLeaveRequestsTable.id));
    res.json(ListCentralPanelLeaveRequestsResponse.parse({ requests }));
  },
);

router.post(
  "/admin/central-panel/leaves/:id/review",
  adminRoleGuard,
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      res.status(400).json({ error: "A valid leave request is required." });
      return;
    }
    const parsed = ReviewCentralPanelLeaveRequestBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Choose approve or reject and provide a rejection note." });
      return;
    }
    const decision = parsed.data.status as LeaveReviewDecision;
    const reviewerNote = normalizeReviewNote(decision, parsed.data.reviewerNote);
    if (decision === "rejected" && reviewerNote === null) {
      res.status(400).json({ error: "Add a short note explaining why this request was rejected." });
      return;
    }
    const [updated] = await db
      .update(staffLeaveRequestsTable)
      .set({
        status: decision,
        reviewerNote,
        reviewedByAdminId: req.session.adminId!,
        reviewedAt: new Date(),
      })
      .where(and(
        eq(staffLeaveRequestsTable.id, id),
        eq(staffLeaveRequestsTable.status, "pending"),
      ))
      .returning({ id: staffLeaveRequestsTable.id });
    if (!updated) {
      const [existing] = await db
        .select({ id: staffLeaveRequestsTable.id })
        .from(staffLeaveRequestsTable)
        .where(eq(staffLeaveRequestsTable.id, id))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: "Leave request not found." });
        return;
      }
      res.status(409).json({ error: "This leave request has already been reviewed." });
      return;
    }
    const request = await detailedRequest(updated.id);
    if (request) {
      void notifyStaff(
        request.staffId,
        decision === "approved" ? "Leave request approved" : "Leave request rejected",
        decision === "approved"
          ? `Your leave on ${request.leaveDate} has been approved.`
          : `Your leave on ${request.leaveDate} was rejected. ${reviewerNote ?? ""}`.trim(),
        "/staff/hrms",
        `leave:${request.id}:${decision}`,
      ).catch((error) => req.log?.warn({ err: error }, "Leave decision notification failed"));
    }
    res.json({ request: validateRequest(request) });
  },
);

export default router;
