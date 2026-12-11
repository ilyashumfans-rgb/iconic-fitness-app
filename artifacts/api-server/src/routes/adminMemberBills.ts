import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { pool } from "@workspace/db";
import { requireAdmin } from "../lib/adminAuth";
import {
  EMPLOYEE_DISCOUNT_COLUMNS,
  MEMBER_BILL_LIST_COLUMNS,
  employeeDiscountInputSchema,
  ensureEmployeeDiscountsTable,
  ensureMemberBillsTable,
} from "../lib/memberBills";

/** Admin review of CRM bill customer notes + employee discount codes. */
const router: IRouter = Router();

const noteStatusFilter = z.enum(["pending", "approved", "rejected", "all"]).catch("pending");

router.get("/admin/member-bills/notes", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const status = noteStatusFilter.parse(req.query.status);
  await ensureMemberBillsTable();
  const result = await pool.query(
    `SELECT ${MEMBER_BILL_LIST_COLUMNS} FROM member_bills b LEFT JOIN gyms g ON g.id = b.gym_id
     WHERE ${status === "all" ? "b.customer_notes_status <> 'none'" : "b.customer_notes_status = $1"}
     ORDER BY b.id DESC LIMIT 200`,
    status === "all" ? [] : [status],
  );
  res.json(result.rows);
});

router.put("/admin/member-bills/:id/note-status", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = Number(req.params.id);
  const parsed = z.object({ status: z.enum(["approved", "rejected"]) }).safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    res.status(400).json({ error: "Choose approve or reject." });
    return;
  }
  await ensureMemberBillsTable();
  const result = await pool.query(
    `UPDATE member_bills SET customer_notes_status = $2, customer_notes_reviewed_at = now()
     WHERE id = $1 AND customer_notes_status <> 'none' RETURNING id`,
    [id, parsed.data.status],
  );
  if (!result.rowCount) {
    res.status(404).json({ error: "Bill note not found." });
    return;
  }
  res.json({ ok: true, status: parsed.data.status });
});

router.get("/admin/employee-discounts", requireAdmin, async (_req: Request, res: Response): Promise<void> => {
  await ensureEmployeeDiscountsTable();
  const result = await pool.query(`SELECT ${EMPLOYEE_DISCOUNT_COLUMNS} FROM employee_discounts ORDER BY id DESC`);
  res.json(result.rows);
});

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

router.post("/admin/employee-discounts", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const parsed = employeeDiscountInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the details." });
    return;
  }
  await ensureEmployeeDiscountsTable();
  const d = parsed.data;
  try {
    const result = await pool.query(
      `INSERT INTO employee_discounts (employee_name, mobile, code, discount_type, discount_value, is_active)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${EMPLOYEE_DISCOUNT_COLUMNS}`,
      [d.employeeName, d.mobile.replace(/\D/g, ""), d.code, d.discountType, d.discountValue, d.isActive],
    );
    res.status(201).json(result.rows[0]);
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.status(409).json({ error: "This discount code is already used." });
      return;
    }
    throw error;
  }
});

router.put("/admin/employee-discounts/:id", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = Number(req.params.id);
  const parsed = employeeDiscountInputSchema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    res.status(400).json({ error: parsed.success ? "Invalid id." : parsed.error.issues[0]?.message ?? "Check the details." });
    return;
  }
  await ensureEmployeeDiscountsTable();
  const d = parsed.data;
  try {
    const result = await pool.query(
      `UPDATE employee_discounts SET employee_name=$2, mobile=$3, code=$4, discount_type=$5, discount_value=$6, is_active=$7
       WHERE id = $1 RETURNING ${EMPLOYEE_DISCOUNT_COLUMNS}`,
      [id, d.employeeName, d.mobile.replace(/\D/g, ""), d.code, d.discountType, d.discountValue, d.isActive],
    );
    if (!result.rowCount) {
      res.status(404).json({ error: "Employee not found." });
      return;
    }
    res.json(result.rows[0]);
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.status(409).json({ error: "This discount code is already used." });
      return;
    }
    throw error;
  }
});

router.delete("/admin/employee-discounts/:id", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid id." });
    return;
  }
  await ensureEmployeeDiscountsTable();
  await pool.query(`DELETE FROM employee_discounts WHERE id = $1`, [id]);
  res.json({ ok: true });
});

export default router;
