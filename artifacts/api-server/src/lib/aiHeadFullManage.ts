import { pool } from "@workspace/db";
import { ensureAiHeadSchema, getAiHeadConfig } from "./aiHead";
import { getMessagingConfig, sendAutomatedMessage } from "./messaging";
import { normalizeOtpPhone } from "./whatsappOtp";

let seoSchemaReady: Promise<void> | null = null;

export function ensureWebsiteSeoSchema(): Promise<void> {
  seoSchemaReady ??= (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS website_seo_pages (
        id serial PRIMARY KEY,
        path text NOT NULL UNIQUE,
        page_title text NOT NULL DEFAULT '',
        meta_description text NOT NULL DEFAULT '',
        meta_keywords text NOT NULL DEFAULT '',
        og_title text NOT NULL DEFAULT '',
        og_description text NOT NULL DEFAULT '',
        og_image_url text NOT NULL DEFAULT '',
        canonical_url text NOT NULL DEFAULT '',
        robots text NOT NULL DEFAULT 'index,follow',
        structured_data_json jsonb NOT NULL DEFAULT '{}'::jsonb,
        hero_heading text NOT NULL DEFAULT '',
        hero_subheading text NOT NULL DEFAULT '',
        body_content_json jsonb NOT NULL DEFAULT '{}'::jsonb,
        is_published boolean NOT NULL DEFAULT true,
        updated_by text NOT NULL DEFAULT 'AI Head',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  })().catch((err) => {
    seoSchemaReady = null;
    throw err;
  });
  return seoSchemaReady;
}

// ---------- 1. FINANCE & TALLY (FULL READ + WRITE + EDIT) ----------

export async function listFinanceRecords(opts: { limit?: number; entityId?: number; gymId?: number }) {
  const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
  const [entities, accounts, periods, vouchers, vendors] = await Promise.all([
    pool.query(`SELECT id, name, legal_name AS "legalName", code, currency, is_active AS "isActive" FROM finance_entities ORDER BY id ASC LIMIT 50`).catch(() => ({ rows: [] })),
    pool.query(
      `SELECT id, entity_id AS "entityId", code, name, account_type AS "accountType", normal_balance AS "normalBalance", is_active AS "isActive"
       FROM finance_accounts
       WHERE ($1::int IS NULL OR entity_id = $1)
       ORDER BY code ASC LIMIT 200`,
      [opts.entityId ?? null],
    ).catch(() => ({ rows: [] })),
    pool.query(
      `SELECT id, entity_id AS "entityId", name, start_date AS "startDate", end_date AS "endDate", status
       FROM finance_periods
       WHERE ($1::int IS NULL OR entity_id = $1)
       ORDER BY start_date DESC LIMIT 50`,
      [opts.entityId ?? null],
    ).catch(() => ({ rows: [] })),
    pool.query(
      `SELECT id, entity_id AS "entityId", gym_id AS "gymId", period_id AS "periodId",
              voucher_number AS "voucherNumber", voucher_date AS "voucherDate",
              memo, status, source_type AS "sourceType", source_id AS "sourceId", created_at AS "createdAt"
       FROM finance_vouchers
       WHERE ($1::int IS NULL OR entity_id = $1)
         AND ($2::int IS NULL OR gym_id = $2)
       ORDER BY voucher_date DESC, id DESC LIMIT $3`,
      [opts.entityId ?? null, opts.gymId ?? null, limit],
    ).catch(() => ({ rows: [] })),
    pool.query(
      `SELECT id, entity_id AS "entityId", gym_id AS "gymId", name, contact_name AS "contactName",
              phone, email, gstin, pan, payment_terms_days AS "paymentTermsDays", is_active AS "isActive"
       FROM finance_vendors
       WHERE ($1::int IS NULL OR entity_id = $1)
         AND ($2::int IS NULL OR gym_id = $2)
       ORDER BY id DESC LIMIT $3`,
      [opts.entityId ?? null, opts.gymId ?? null, limit],
    ).catch(() => ({ rows: [] })),
  ]);

  return {
    entities: entities.rows,
    accounts: accounts.rows,
    periods: periods.rows,
    vouchers: vouchers.rows,
    vendors: vendors.rows,
  };
}

export async function upsertFinanceAccount(input: {
  id?: number;
  entityId: number;
  code: string;
  name: string;
  accountType: "asset" | "liability" | "equity" | "income" | "expense";
  normalBalance: "debit" | "credit";
  isActive?: boolean;
}) {
  if (input.id) {
    const { rows } = await pool.query(
      `UPDATE finance_accounts
       SET code = $1, name = $2, account_type = $3, normal_balance = $4, is_active = COALESCE($5, is_active)
       WHERE id = $6
       RETURNING id, entity_id AS "entityId", code, name, account_type AS "accountType", normal_balance AS "normalBalance", is_active AS "isActive"`,
      [input.code.trim(), input.name.trim(), input.accountType, input.normalBalance, input.isActive ?? null, input.id],
    );
    if (!rows[0]) throw new Error(`Finance account #${input.id} not found.`);
    return { updated: true, account: rows[0] };
  }

  const { rows } = await pool.query(
    `INSERT INTO finance_accounts (entity_id, code, name, account_type, normal_balance, is_active, created_by_staff_id)
     VALUES ($1, $2, $3, $4, $5, $6, 0)
     ON CONFLICT (entity_id, code) DO UPDATE
       SET name = EXCLUDED.name, account_type = EXCLUDED.account_type, normal_balance = EXCLUDED.normal_balance, is_active = EXCLUDED.is_active
     RETURNING id, entity_id AS "entityId", code, name, account_type AS "accountType", normal_balance AS "normalBalance", is_active AS "isActive"`,
    [input.entityId, input.code.trim(), input.name.trim(), input.accountType, input.normalBalance, input.isActive ?? true],
  );
  return { created: true, account: rows[0] };
}

export async function createOrEditFinanceVoucher(input: {
  id?: number;
  entityId?: number;
  gymId?: number;
  periodId?: number;
  voucherNumber?: string;
  voucherDate?: string;
  memo?: string;
  status?: "draft" | "pending" | "posted";
  lines?: Array<{
    accountId: number;
    description?: string;
    debitInr?: number;
    creditInr?: number;
  }>;
}) {
  if (input.id) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows: updatedRows } = await client.query(
        `UPDATE finance_vouchers
         SET voucher_date = COALESCE($1, voucher_date),
             memo = COALESCE($2, memo),
             status = COALESCE($3, status),
             posted_at = CASE WHEN $3 = 'posted' THEN COALESCE(posted_at, now()) ELSE posted_at END
         WHERE id = $4
         RETURNING id, entity_id AS "entityId", gym_id AS "gymId", period_id AS "periodId",
                   voucher_number AS "voucherNumber", voucher_date AS "voucherDate", memo, status`,
        [input.voucherDate ?? null, input.memo ?? null, input.status ?? null, input.id],
      );
      if (!updatedRows[0]) {
        await client.query("ROLLBACK");
        throw new Error(`Finance voucher #${input.id} not found.`);
      }
      if (Array.isArray(input.lines) && input.lines.length > 0) {
        const totalDebit = input.lines.reduce((s, l) => s + Math.round((l.debitInr ?? 0) * 100), 0);
        const totalCredit = input.lines.reduce((s, l) => s + Math.round((l.creditInr ?? 0) * 100), 0);
        if (totalDebit !== totalCredit || totalDebit <= 0) {
          await client.query("ROLLBACK");
          throw new Error(`Voucher lines must balance and be > 0 (debit=${totalDebit / 100}, credit=${totalCredit / 100}).`);
        }
        await client.query(`DELETE FROM finance_voucher_lines WHERE voucher_id = $1`, [input.id]);
        for (const line of input.lines) {
          await client.query(
            `INSERT INTO finance_voucher_lines (voucher_id, account_id, description, debit_paise, credit_paise)
             VALUES ($1, $2, $3, $4, $5)`,
            [
              input.id,
              line.accountId,
              (line.description ?? "").trim(),
              Math.round((line.debitInr ?? 0) * 100),
              Math.round((line.creditInr ?? 0) * 100),
            ],
          );
        }
      }
      await client.query("COMMIT");
      return { updated: true, voucher: updatedRows[0] };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  if (!input.entityId || !input.gymId || !input.periodId || !input.voucherDate || !input.lines?.length) {
    throw new Error("Creating a voucher requires entityId, gymId, periodId, voucherDate, and balanced lines.");
  }
  const totalDebit = input.lines.reduce((s, l) => s + Math.round((l.debitInr ?? 0) * 100), 0);
  const totalCredit = input.lines.reduce((s, l) => s + Math.round((l.creditInr ?? 0) * 100), 0);
  if (totalDebit !== totalCredit || totalDebit <= 0) {
    throw new Error(`Voucher lines must balance and be > 0 (debit=${totalDebit / 100}, credit=${totalCredit / 100}).`);
  }
  const voucherNumber = (input.voucherNumber?.trim() || `AI-${Date.now()}`).slice(0, 60);
  const status = input.status ?? "posted";
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `INSERT INTO finance_vouchers
         (entity_id, gym_id, period_id, voucher_number, voucher_date, memo, status, source_type, created_by_staff_id, posted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'ai_head', 0, CASE WHEN $7 = 'posted' THEN now() ELSE NULL END)
       RETURNING id, entity_id AS "entityId", gym_id AS "gymId", period_id AS "periodId",
                 voucher_number AS "voucherNumber", voucher_date AS "voucherDate", memo, status`,
      [input.entityId, input.gymId, input.periodId, voucherNumber, input.voucherDate, (input.memo ?? "").trim(), status],
    );
    const voucher = rows[0]!;
    for (const line of input.lines) {
      await client.query(
        `INSERT INTO finance_voucher_lines (voucher_id, account_id, description, debit_paise, credit_paise)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          voucher.id,
          line.accountId,
          (line.description ?? "").trim(),
          Math.round((line.debitInr ?? 0) * 100),
          Math.round((line.creditInr ?? 0) * 100),
        ],
      );
    }
    await client.query("COMMIT");
    return { created: true, voucher, totalInr: totalDebit / 100 };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function upsertFinanceVendor(input: {
  id?: number;
  entityId: number;
  gymId: number;
  name: string;
  contactName?: string;
  phone?: string;
  email?: string;
  gstin?: string;
  pan?: string;
  address?: string;
  paymentTermsDays?: number;
  isActive?: boolean;
}) {
  const normalized = input.name.trim().toLowerCase().replace(/\s+/g, " ");
  if (input.id) {
    const { rows } = await pool.query(
      `UPDATE finance_vendors
       SET name = $1, normalized_name = $2, contact_name = COALESCE($3, contact_name),
           phone = COALESCE($4, phone), email = COALESCE($5, email), gstin = COALESCE($6, gstin),
           pan = COALESCE($7, pan), address = COALESCE($8, address),
           payment_terms_days = COALESCE($9, payment_terms_days),
           is_active = COALESCE($10, is_active), updated_at = now()
       WHERE id = $11
       RETURNING id, entity_id AS "entityId", gym_id AS "gymId", name, contact_name AS "contactName", phone, email, gstin, is_active AS "isActive"`,
      [
        input.name.trim(),
        normalized,
        input.contactName ?? null,
        input.phone ?? null,
        input.email ?? null,
        input.gstin ?? null,
        input.pan ?? null,
        input.address ?? null,
        input.paymentTermsDays ?? null,
        input.isActive ?? null,
        input.id,
      ],
    );
    if (!rows[0]) throw new Error(`Finance vendor #${input.id} not found.`);
    return { updated: true, vendor: rows[0] };
  }
  const { rows } = await pool.query(
    `INSERT INTO finance_vendors
       (entity_id, gym_id, name, normalized_name, contact_name, phone, email, gstin, pan, address, payment_terms_days, is_active, created_by_staff_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,0)
     RETURNING id, entity_id AS "entityId", gym_id AS "gymId", name, contact_name AS "contactName", phone, email, gstin, is_active AS "isActive"`,
    [
      input.entityId,
      input.gymId,
      input.name.trim(),
      normalized,
      (input.contactName ?? "").trim(),
      (input.phone ?? "").trim(),
      (input.email ?? "").trim(),
      (input.gstin ?? "").trim(),
      (input.pan ?? "").trim(),
      (input.address ?? "").trim(),
      input.paymentTermsDays ?? 30,
      input.isActive ?? true,
    ],
  );
  return { created: true, vendor: rows[0] };
}

// ---------- 2. WEBSITE PAGES, CONTENT & SEO OPTIMIZATION ----------

export async function listWebsitePagesAndSeo() {
  await ensureWebsiteSeoSchema();
  const [pages, slides, faqs] = await Promise.all([
    pool.query(
      `SELECT id, path, page_title AS "pageTitle", meta_description AS "metaDescription",
              meta_keywords AS "metaKeywords", og_title AS "ogTitle", og_description AS "ogDescription",
              og_image_url AS "ogImageUrl", canonical_url AS "canonicalUrl", robots,
              structured_data_json AS "structuredDataJson", hero_heading AS "heroHeading",
              hero_subheading AS "heroSubheading", body_content_json AS "bodyContentJson",
              is_published AS "isPublished", updated_by AS "updatedBy", updated_at AS "updatedAt"
       FROM website_seo_pages ORDER BY path ASC`,
    ),
    pool.query(
      `SELECT id, kind, media_url AS "mediaUrl", title, subtitle, cta_label AS "ctaLabel",
              cta_url AS "ctaUrl", audience, sort_order AS "sortOrder", is_active AS "isActive"
       FROM home_slides ORDER BY sort_order ASC, id ASC LIMIT 100`,
    ).catch(() => ({ rows: [] })),
    pool.query(
      `SELECT id, question, answer, category, sort_order AS "sortOrder", is_active AS "isActive"
       FROM faqs ORDER BY sort_order ASC, id ASC LIMIT 200`,
    ).catch(() => ({ rows: [] })),
  ]);
  return {
    pages: pages.rows,
    homeSlides: slides.rows,
    faqs: faqs.rows,
  };
}

export async function upsertWebsitePageAndSeo(input: {
  path: string;
  pageTitle?: string;
  metaDescription?: string;
  metaKeywords?: string;
  ogTitle?: string;
  ogDescription?: string;
  ogImageUrl?: string;
  canonicalUrl?: string;
  robots?: string;
  structuredDataJson?: Record<string, unknown>;
  heroHeading?: string;
  heroSubheading?: string;
  bodyContentJson?: Record<string, unknown>;
  isPublished?: boolean;
  updatedBy?: string;
}) {
  await ensureWebsiteSeoSchema();
  const cleanPath = input.path.trim().startsWith("/") ? input.path.trim() : `/${input.path.trim()}`;
  const { rows } = await pool.query(
    `INSERT INTO website_seo_pages
       (path, page_title, meta_description, meta_keywords, og_title, og_description, og_image_url,
        canonical_url, robots, structured_data_json, hero_heading, hero_subheading, body_content_json,
        is_published, updated_by, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13::jsonb,$14,$15,now())
     ON CONFLICT (path) DO UPDATE SET
       page_title = COALESCE(NULLIF($2, ''), website_seo_pages.page_title),
       meta_description = COALESCE(NULLIF($3, ''), website_seo_pages.meta_description),
       meta_keywords = COALESCE(NULLIF($4, ''), website_seo_pages.meta_keywords),
       og_title = COALESCE(NULLIF($5, ''), website_seo_pages.og_title),
       og_description = COALESCE(NULLIF($6, ''), website_seo_pages.og_description),
       og_image_url = COALESCE(NULLIF($7, ''), website_seo_pages.og_image_url),
       canonical_url = COALESCE(NULLIF($8, ''), website_seo_pages.canonical_url),
       robots = COALESCE(NULLIF($9, ''), website_seo_pages.robots),
       structured_data_json = CASE WHEN $10::jsonb <> '{}'::jsonb THEN $10::jsonb ELSE website_seo_pages.structured_data_json END,
       hero_heading = COALESCE(NULLIF($11, ''), website_seo_pages.hero_heading),
       hero_subheading = COALESCE(NULLIF($12, ''), website_seo_pages.hero_subheading),
       body_content_json = CASE WHEN $13::jsonb <> '{}'::jsonb THEN $13::jsonb ELSE website_seo_pages.body_content_json END,
       is_published = COALESCE($16, website_seo_pages.is_published),
       updated_by = $15,
       updated_at = now()
     RETURNING id, path, page_title AS "pageTitle", meta_description AS "metaDescription",
               meta_keywords AS "metaKeywords", hero_heading AS "heroHeading",
               hero_subheading AS "heroSubheading", is_published AS "isPublished", updated_at AS "updatedAt"`,
    [
      cleanPath,
      input.pageTitle ?? "",
      input.metaDescription ?? "",
      input.metaKeywords ?? "",
      input.ogTitle ?? "",
      input.ogDescription ?? "",
      input.ogImageUrl ?? "",
      input.canonicalUrl ?? "",
      input.robots ?? "index,follow",
      JSON.stringify(input.structuredDataJson ?? {}),
      input.heroHeading ?? "",
      input.heroSubheading ?? "",
      JSON.stringify(input.bodyContentJson ?? {}),
      input.isPublished ?? true,
      input.updatedBy ?? "AI Head",
      input.isPublished ?? null,
    ],
  );
  return { saved: true, page: rows[0] };
}

export async function manageHomeSlide(input: {
  action: "create" | "update" | "delete";
  id?: number;
  kind?: string;
  mediaUrl?: string;
  title?: string;
  subtitle?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  audience?: string;
  sortOrder?: number;
  isActive?: boolean;
}) {
  if (input.action === "delete") {
    if (!input.id) throw new Error("id is required to delete a home slide.");
    await pool.query(`DELETE FROM home_slides WHERE id = $1`, [input.id]);
    return { deleted: true, id: input.id };
  }
  if (input.action === "update") {
    if (!input.id) throw new Error("id is required to update a home slide.");
    const { rows } = await pool.query(
      `UPDATE home_slides
       SET kind = COALESCE($1, kind),
           media_url = COALESCE($2, media_url),
           title = COALESCE($3, title),
           subtitle = COALESCE($4, subtitle),
           cta_label = COALESCE($5, cta_label),
           cta_url = COALESCE($6, cta_url),
           audience = COALESCE($7, audience),
           sort_order = COALESCE($8, sort_order),
           is_active = COALESCE($9, is_active)
       WHERE id = $10
       RETURNING id, kind, title, subtitle, cta_label AS "ctaLabel", cta_url AS "ctaUrl", audience, sort_order AS "sortOrder", is_active AS "isActive"`,
      [
        input.kind ?? null,
        input.mediaUrl ?? null,
        input.title ?? null,
        input.subtitle ?? null,
        input.ctaLabel ?? null,
        input.ctaUrl ?? null,
        input.audience ?? null,
        input.sortOrder ?? null,
        input.isActive ?? null,
        input.id,
      ],
    );
    if (!rows[0]) throw new Error(`Home slide #${input.id} not found.`);
    return { updated: true, slide: rows[0] };
  }
  const { rows } = await pool.query(
    `INSERT INTO home_slides (kind, media_url, title, subtitle, cta_label, cta_url, audience, sort_order, is_active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING id, kind, title, subtitle, cta_label AS "ctaLabel", cta_url AS "ctaUrl", audience, sort_order AS "sortOrder", is_active AS "isActive"`,
    [
      input.kind ?? "image",
      input.mediaUrl ?? "",
      input.title ?? "",
      input.subtitle ?? "",
      input.ctaLabel ?? "",
      input.ctaUrl ?? "",
      input.audience ?? "all",
      input.sortOrder ?? 0,
      input.isActive ?? true,
    ],
  );
  return { created: true, slide: rows[0] };
}

export async function manageFaq(input: {
  action: "create" | "update" | "delete";
  id?: number;
  question?: string;
  answer?: string;
  category?: string;
  sortOrder?: number;
  isActive?: boolean;
}) {
  if (input.action === "delete") {
    if (!input.id) throw new Error("id is required to delete an FAQ.");
    await pool.query(`DELETE FROM faqs WHERE id = $1`, [input.id]);
    return { deleted: true, id: input.id };
  }
  if (input.action === "update") {
    if (!input.id) throw new Error("id is required to update an FAQ.");
    const { rows } = await pool.query(
      `UPDATE faqs
       SET question = COALESCE($1, question),
           answer = COALESCE($2, answer),
           category = COALESCE($3, category),
           sort_order = COALESCE($4, sort_order),
           is_active = COALESCE($5, is_active),
           updated_at = now()
       WHERE id = $6
       RETURNING id, question, answer, category, sort_order AS "sortOrder", is_active AS "isActive"`,
      [input.question ?? null, input.answer ?? null, input.category ?? null, input.sortOrder ?? null, input.isActive ?? null, input.id],
    );
    if (!rows[0]) throw new Error(`FAQ #${input.id} not found.`);
    return { updated: true, faq: rows[0] };
  }
  if (!input.question?.trim() || !input.answer?.trim()) {
    throw new Error("question and answer are required to create an FAQ.");
  }
  const { rows } = await pool.query(
    `INSERT INTO faqs (question, answer, category, sort_order, is_active)
     VALUES ($1,$2,$3,$4,$5)
     RETURNING id, question, answer, category, sort_order AS "sortOrder", is_active AS "isActive"`,
    [input.question.trim(), input.answer.trim(), input.category?.trim() || "General", input.sortOrder ?? 0, input.isActive ?? true],
  );
  return { created: true, faq: rows[0] };
}

// ---------- 3. WEBSITE REVIEWS & COMPLAINTS (REPUTATION 360) ----------

export async function listWebsiteReviews(opts: { gymId?: number; moderationStatus?: string; limit?: number }) {
  const limit = Math.min(Math.max(Number(opts.limit) || 100, 1), 300);
  const { rows } = await pool.query(
    `SELECT id, reviewer_name AS "reviewerName", branch_name AS "branchName",
            gym_id AS "gymId", trainer_id AS "trainerId", author_user_id AS "authorUserId",
            moderation_status AS "moderationStatus", review_text AS "reviewText",
            rating, is_sample AS "isSample", is_published AS "isPublished",
            sort_order AS "sortOrder", created_at AS "createdAt"
     FROM branch_reviews
     WHERE ($1::int IS NULL OR gym_id = $1)
       AND ($2::text IS NULL OR moderation_status = $2)
     ORDER BY created_at DESC, id DESC
     LIMIT $3`,
    [opts.gymId ?? null, opts.moderationStatus ?? null, limit],
  );
  return { count: rows.length, reviews: rows };
}

export async function manageWebsiteReview(input: {
  action: "create" | "update" | "moderate" | "delete";
  id?: number;
  reviewerName?: string;
  branchName?: string;
  gymId?: number | null;
  reviewText?: string;
  rating?: number;
  moderationStatus?: "pending" | "approved" | "rejected";
  isPublished?: boolean;
  isSample?: boolean;
  sortOrder?: number;
}) {
  if (input.action === "delete") {
    if (!input.id) throw new Error("id is required to delete a review.");
    await pool.query(`DELETE FROM branch_reviews WHERE id = $1`, [input.id]);
    return { deleted: true, id: input.id };
  }
  if (input.action === "create") {
    if (!input.reviewerName?.trim() || !input.branchName?.trim() || !input.reviewText?.trim()) {
      throw new Error("reviewerName, branchName, and reviewText are required to create a review.");
    }
    const rating = Math.min(5, Math.max(1, Number(input.rating ?? 5)));
    const { rows } = await pool.query(
      `INSERT INTO branch_reviews (reviewer_name, branch_name, gym_id, review_text, rating, is_sample, is_published, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING id, reviewer_name AS "reviewerName", branch_name AS "branchName", gym_id AS "gymId",
                 review_text AS "reviewText", rating, is_published AS "isPublished"`,
      [
        input.reviewerName.trim(),
        input.branchName.trim(),
        input.gymId ?? null,
        input.reviewText.trim(),
        rating,
        input.isSample ?? false,
        input.isPublished ?? true,
        input.sortOrder ?? 0,
      ],
    );
    return { created: true, review: rows[0] };
  }
  if (!input.id) throw new Error("id is required to update or moderate a review.");
  const nextStatus = input.moderationStatus ?? null;
  const nextPublished =
    nextStatus === "rejected"
      ? false
      : nextStatus === "approved"
        ? (input.isPublished ?? true)
        : (input.isPublished ?? null);
  const { rows } = await pool.query(
    `UPDATE branch_reviews
     SET reviewer_name = COALESCE($1, reviewer_name),
         branch_name = COALESCE($2, branch_name),
         review_text = COALESCE($3, review_text),
         rating = COALESCE($4, rating),
         moderation_status = CASE WHEN author_user_id IS NOT NULL AND $5::text IS NOT NULL THEN $5 ELSE moderation_status END,
         is_published = COALESCE($6, is_published),
         sort_order = COALESCE($7, sort_order),
         updated_at = now()
     WHERE id = $8
     RETURNING id, reviewer_name AS "reviewerName", branch_name AS "branchName", gym_id AS "gymId",
               review_text AS "reviewText", rating, moderation_status AS "moderationStatus", is_published AS "isPublished"`,
    [
      input.reviewerName ?? null,
      input.branchName ?? null,
      input.reviewText ?? null,
      input.rating ?? null,
      nextStatus,
      nextPublished,
      input.sortOrder ?? null,
      input.id,
    ],
  );
  if (!rows[0]) throw new Error(`Review #${input.id} not found.`);
  return { updated: true, review: rows[0] };
}

export async function listAndManageComplaints(input: {
  action: "list" | "update";
  id?: number;
  gymId?: number;
  status?: "open" | "in_progress" | "resolved";
  response?: string;
  assignedStaffId?: number | null;
  limit?: number;
}) {
  if (input.action === "update") {
    if (!input.id) throw new Error("id is required to update a complaint.");
    const { rows } = await pool.query(
      `UPDATE complaints
       SET status = COALESCE($1, status),
           response = COALESCE($2, response),
           assigned_staff_id = COALESCE($3, assigned_staff_id),
           updated_at = now()
       WHERE id = $4
       RETURNING id, member_name AS "memberName", mobile, gym_id AS "gymId", gym_name AS "gymName",
                 subject, status, response, assigned_staff_id AS "assignedStaffId", updated_at AS "updatedAt"`,
      [input.status ?? null, input.response ?? null, input.assignedStaffId ?? null, input.id],
    );
    if (!rows[0]) throw new Error(`Complaint #${input.id} not found.`);
    return { updated: true, complaint: rows[0] };
  }
  const limit = Math.min(Math.max(Number(input.limit) || 50, 1), 200);
  const { rows } = await pool.query(
    `SELECT id, member_name AS "memberName", mobile, gym_id AS "gymId", gym_name AS "gymName",
            subject, message, status, response, assigned_staff_id AS "assignedStaffId", created_at AS "createdAt"
     FROM complaints
     WHERE ($1::int IS NULL OR gym_id = $1)
       AND ($2::text IS NULL OR status = $2)
     ORDER BY created_at DESC LIMIT $3`,
    [input.gymId ?? null, input.status ?? null, limit],
  );
  return { count: rows.length, complaints: rows };
}

// ---------- 4. PACKAGES, COUPONS & BRANCHES ----------

export async function listPackagesAndCoupons() {
  const [packages, categories, coupons] = await Promise.all([
    pool.query(
      `SELECT id, name, tagline, billing_period AS "billingPeriod", price_inr AS "priceInr",
              original_price_inr AS "originalPriceInr", min_price_inr AS "minPriceInr",
              max_price_inr AS "maxPriceInr", gyms_included AS "gymsIncluded",
              classes_per_month AS "classesPerMonth", perks, badge, popular,
              image_url AS "imageUrl", show_online AS "showOnline", category_id AS "categoryId",
              package_type AS "packageType", service_name AS "serviceName", duration_label AS "durationLabel"
       FROM memberships ORDER BY id ASC LIMIT 200`,
    ),
    pool.query(
      `SELECT id, name, sort_order AS "sortOrder", is_active AS "isActive", image_url AS "imageUrl"
       FROM package_categories ORDER BY sort_order ASC, id ASC`,
    ).catch(() => ({ rows: [] })),
    pool.query(
      `SELECT id, code, description, discount_type AS "discountType", discount_value AS "discountValue",
              max_discount_inr AS "maxDiscountInr", min_amount_inr AS "minAmountInr",
              applies_to AS "appliesTo", max_uses AS "maxUses", used_count AS "usedCount",
              expires_on AS "expiresOn", is_active AS "isActive"
       FROM coupons ORDER BY id DESC LIMIT 100`,
    ).catch(() => ({ rows: [] })),
  ]);
  return {
    packages: packages.rows,
    categories: categories.rows,
    coupons: coupons.rows,
  };
}

export async function managePackage(input: {
  action: "create" | "update" | "delete";
  id?: number;
  name?: string;
  tagline?: string;
  billingPeriod?: string;
  priceInr?: number;
  originalPriceInr?: number;
  minPriceInr?: number | null;
  maxPriceInr?: number | null;
  gymsIncluded?: number;
  classesPerMonth?: number;
  perks?: string[];
  badge?: string;
  popular?: boolean;
  showOnline?: boolean;
  imageUrl?: string;
  categoryId?: number;
  packageType?: string;
  serviceName?: string;
  durationLabel?: string;
}) {
  if (input.action === "delete") {
    if (!input.id) throw new Error("id is required to delete a package.");
    await pool.query(`DELETE FROM memberships WHERE id = $1`, [input.id]);
    return { deleted: true, id: input.id };
  }
  if (input.action === "update") {
    if (!input.id) throw new Error("id is required to update a package.");
    const { rows } = await pool.query(
      `UPDATE memberships
       SET name = COALESCE($1, name),
           tagline = COALESCE($2, tagline),
           billing_period = COALESCE($3, billing_period),
           price_inr = COALESCE($4, price_inr),
           original_price_inr = COALESCE($5, original_price_inr),
           min_price_inr = CASE WHEN $6::int IS NOT NULL THEN $6 ELSE min_price_inr END,
           max_price_inr = CASE WHEN $7::int IS NOT NULL THEN $7 ELSE max_price_inr END,
           gyms_included = COALESCE($8, gyms_included),
           classes_per_month = COALESCE($9, classes_per_month),
           perks = COALESCE($10, perks),
           badge = COALESCE($11, badge),
           popular = COALESCE($12, popular),
           show_online = COALESCE($13, show_online),
           image_url = COALESCE($14, image_url),
           category_id = COALESCE($15, category_id),
           package_type = COALESCE($16, package_type),
           service_name = COALESCE($17, service_name),
           duration_label = COALESCE($18, duration_label)
       WHERE id = $19
       RETURNING id, name, tagline, billing_period AS "billingPeriod", price_inr AS "priceInr",
                 original_price_inr AS "originalPriceInr", show_online AS "showOnline", popular, badge`,
      [
        input.name ?? null,
        input.tagline ?? null,
        input.billingPeriod ?? null,
        input.priceInr ?? null,
        input.originalPriceInr ?? null,
        input.minPriceInr ?? null,
        input.maxPriceInr ?? null,
        input.gymsIncluded ?? null,
        input.classesPerMonth ?? null,
        input.perks ?? null,
        input.badge ?? null,
        input.popular ?? null,
        input.showOnline ?? null,
        input.imageUrl ?? null,
        input.categoryId ?? null,
        input.packageType ?? null,
        input.serviceName ?? null,
        input.durationLabel ?? null,
        input.id,
      ],
    );
    if (!rows[0]) throw new Error(`Package #${input.id} not found.`);
    return { updated: true, package: rows[0] };
  }
  if (!input.name?.trim() || input.priceInr == null) {
    throw new Error("name and priceInr are required to create a package.");
  }
  const { rows } = await pool.query(
    `INSERT INTO memberships
       (name, tagline, billing_period, price_inr, original_price_inr, min_price_inr, max_price_inr,
        gyms_included, classes_per_month, perks, badge, popular, show_online, image_url, category_id,
        package_type, service_name, duration_label)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     RETURNING id, name, tagline, billing_period AS "billingPeriod", price_inr AS "priceInr",
               original_price_inr AS "originalPriceInr", show_online AS "showOnline", popular, badge`,
    [
      input.name.trim(),
      input.tagline ?? "",
      input.billingPeriod ?? "annual",
      input.priceInr,
      input.originalPriceInr ?? input.priceInr,
      input.minPriceInr ?? null,
      input.maxPriceInr ?? null,
      input.gymsIncluded ?? 1,
      input.classesPerMonth ?? 30,
      input.perks ?? [],
      input.badge ?? "",
      input.popular ?? false,
      input.showOnline ?? true,
      input.imageUrl ?? "",
      input.categoryId ?? 0,
      input.packageType ?? "membership",
      input.serviceName ?? "Membership",
      input.durationLabel ?? "",
    ],
  );
  return { created: true, package: rows[0] };
}

export async function manageCoupon(input: {
  action: "create" | "update" | "delete";
  id?: number;
  code?: string;
  description?: string;
  discountType?: "percent" | "flat";
  discountValue?: number;
  maxDiscountInr?: number;
  minAmountInr?: number;
  appliesTo?: "all" | "membership" | "pt";
  maxUses?: number;
  expiresOn?: string | null;
  isActive?: boolean;
}) {
  if (input.action === "delete") {
    if (!input.id) throw new Error("id is required to delete a coupon.");
    await pool.query(`DELETE FROM coupons WHERE id = $1`, [input.id]);
    return { deleted: true, id: input.id };
  }
  if (input.action === "update") {
    if (!input.id) throw new Error("id is required to update a coupon.");
    const { rows } = await pool.query(
      `UPDATE coupons
       SET code = COALESCE($1, code),
           description = COALESCE($2, description),
           discount_type = COALESCE($3, discount_type),
           discount_value = COALESCE($4, discount_value),
           max_discount_inr = COALESCE($5, max_discount_inr),
           min_amount_inr = COALESCE($6, min_amount_inr),
           applies_to = COALESCE($7, applies_to),
           max_uses = COALESCE($8, max_uses),
           expires_on = COALESCE($9, expires_on),
           is_active = COALESCE($10, is_active),
           updated_at = now()
       WHERE id = $11
       RETURNING id, code, description, discount_type AS "discountType", discount_value AS "discountValue", is_active AS "isActive"`,
      [
        input.code ? input.code.trim().toUpperCase() : null,
        input.description ?? null,
        input.discountType ?? null,
        input.discountValue ?? null,
        input.maxDiscountInr ?? null,
        input.minAmountInr ?? null,
        input.appliesTo ?? null,
        input.maxUses ?? null,
        input.expiresOn ?? null,
        input.isActive ?? null,
        input.id,
      ],
    );
    if (!rows[0]) throw new Error(`Coupon #${input.id} not found.`);
    return { updated: true, coupon: rows[0] };
  }
  if (!input.code?.trim() || input.discountValue == null) {
    throw new Error("code and discountValue are required to create a coupon.");
  }
  const { rows } = await pool.query(
    `INSERT INTO coupons (code, description, discount_type, discount_value, max_discount_inr, min_amount_inr, applies_to, max_uses, expires_on, is_active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING id, code, description, discount_type AS "discountType", discount_value AS "discountValue", is_active AS "isActive"`,
    [
      input.code.trim().toUpperCase(),
      input.description ?? "",
      input.discountType ?? "flat",
      input.discountValue,
      input.maxDiscountInr ?? 0,
      input.minAmountInr ?? 0,
      input.appliesTo ?? "all",
      input.maxUses ?? 0,
      input.expiresOn ?? null,
      input.isActive ?? true,
    ],
  );
  return { created: true, coupon: rows[0] };
}

export async function manageBranch(input: {
  action: "list" | "update";
  id?: number;
  name?: string;
  address?: string;
  city?: string;
  phone?: string;
  description?: string;
  hours?: string;
  rating?: number;
  isVerified?: boolean;
}) {
  if (input.action === "list") {
    const { rows } = await pool.query(
      `SELECT id, name, address, city, phone, description, hours, rating, is_verified AS "isVerified"
       FROM gyms ORDER BY id ASC LIMIT 100`,
    );
    return { count: rows.length, branches: rows };
  }
  if (!input.id) throw new Error("id is required to update a branch.");
  const { rows } = await pool.query(
    `UPDATE gyms
     SET name = COALESCE($1, name),
         address = COALESCE($2, address),
         city = COALESCE($3, city),
         phone = COALESCE($4, phone),
         description = COALESCE($5, description),
         hours = COALESCE($6, hours),
         rating = COALESCE($7, rating),
         is_verified = COALESCE($8, is_verified)
     WHERE id = $9
     RETURNING id, name, address, city, phone, description, hours, rating, is_verified AS "isVerified"`,
    [
      input.name ?? null,
      input.address ?? null,
      input.city ?? null,
      input.phone ?? null,
      input.description ?? null,
      input.hours ?? null,
      input.rating ?? null,
      input.isVerified ?? null,
      input.id,
    ],
  );
  if (!rows[0]) throw new Error(`Branch #${input.id} not found.`);
  return { updated: true, branch: rows[0] };
}

export async function manageCompanyInstruction(input: {
  action: "create" | "update" | "delete";
  id?: number;
  category?: string;
  title?: string;
  content?: string;
  priority?: string;
  isActive?: boolean;
}) {
  await ensureAiHeadSchema();
  if (input.action === "delete") {
    if (!input.id) throw new Error("id is required to delete an instruction.");
    await pool.query(`DELETE FROM ai_head_instructions WHERE id = $1`, [input.id]);
    return { deleted: true, id: input.id };
  }
  if (input.action === "update") {
    if (!input.id) throw new Error("id is required to update an instruction.");
    const { rows } = await pool.query(
      `UPDATE ai_head_instructions
       SET category = COALESCE($1, category),
           title = COALESCE($2, title),
           content = COALESCE($3, content),
           priority = COALESCE($4, priority),
           is_active = COALESCE($5, is_active),
           updated_at = now()
       WHERE id = $6
       RETURNING id, category, title, content, priority, is_active AS "isActive"`,
      [input.category ?? null, input.title ?? null, input.content ?? null, input.priority ?? null, input.isActive ?? null, input.id],
    );
    if (!rows[0]) throw new Error(`Instruction #${input.id} not found.`);
    return { updated: true, instruction: rows[0] };
  }
  if (!input.title?.trim() || !input.content?.trim()) {
    throw new Error("title and content are required to create an instruction.");
  }
  const { rows } = await pool.query(
    `INSERT INTO ai_head_instructions (category, title, content, priority, is_active)
     VALUES ($1,$2,$3,$4,$5)
     RETURNING id, category, title, content, priority, is_active AS "isActive"`,
    [input.category ?? "executive", input.title.trim(), input.content.trim(), input.priority ?? "high", input.isActive ?? true],
  );
  return { created: true, instruction: rows[0] };
}

// ---------- 5. LIVE WHATSAPP, AUTOMATIONS & PRODUCTION CONTROL ----------

let automationSchemaReady: Promise<void> | null = null;

export function ensureAiHeadAutomationsSchema(): Promise<void> {
  automationSchemaReady ??= (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ai_head_automations (
        id serial PRIMARY KEY,
        key text NOT NULL UNIQUE,
        name text NOT NULL,
        channel text NOT NULL DEFAULT 'whatsapp',
        trigger_event text NOT NULL DEFAULT 'custom',
        template_name text NOT NULL DEFAULT '',
        message_template text NOT NULL DEFAULT '',
        config_json jsonb NOT NULL DEFAULT '{}'::jsonb,
        is_active boolean NOT NULL DEFAULT true,
        updated_by text NOT NULL DEFAULT 'AI Head',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  })().catch((err) => {
    automationSchemaReady = null;
    throw err;
  });
  return automationSchemaReady;
}

export async function getWhatsappAndProductionStatus() {
  await Promise.all([ensureAiHeadSchema(), ensureAiHeadAutomationsSchema()]);
  const [config, msgConfig, automationsRes] = await Promise.all([
    getAiHeadConfig(),
    getMessagingConfig().catch(() => null),
    pool.query(
      `SELECT id, key, name, channel, trigger_event AS "triggerEvent",
              template_name AS "templateName", message_template AS "messageTemplate",
              config_json AS "configJson", is_active AS "isActive", updated_at AS "updatedAt"
       FROM ai_head_automations ORDER BY id ASC`,
    ),
  ]);
  const w4uConfigured = Boolean(process.env.W4U_API_KEY && process.env.W4U_API_SECRET);
  return {
    environment: process.env.NODE_ENV || "development",
    productionWriteEnabled: config.productionWriteEnabled,
    emergencyKillSwitch: config.emergencyKillSwitch,
    whatsapp: {
      w4uIntegrated: w4uConfigured,
      w4uEndpoint: "https://iconicfitnesshsr.w4u.in/api/wapi/v1",
      twilioWhatsappEnabled: Boolean(msgConfig?.whatsappEnabled && msgConfig?.twilioAccountSid),
      liveSendingReady: w4uConfigured || Boolean(msgConfig?.whatsappEnabled && msgConfig?.twilioAccountSid),
    },
    automations: automationsRes.rows,
    deploymentNote:
      "All database, CRM, Finance/Tally, SEO, website content, reviews, packages, and WhatsApp actions execute LIVE in production immediately. Only source-code deployments require clicking Publish in the Replit workspace.",
  };
}

export async function sendWhatsappFromAiHead(input: {
  phone: string;
  message?: string;
  templateName?: string;
  templateLanguage?: string;
  templateParams?: string[];
  leadId?: number | null;
}) {
  const normalized = normalizeOtpPhone(input.phone);
  if (!normalized) {
    throw new Error("Provide a valid 10-digit Indian mobile number (with or without +91).");
  }
  const apiKey = process.env.W4U_API_KEY;
  const apiSecret = process.env.W4U_API_SECRET;

  if (apiKey && apiSecret) {
    const isTemplate = Boolean(input.templateName?.trim());
    const endpoint = isTemplate
      ? "https://iconicfitnesshsr.w4u.in/api/wapi/v1?resource=send/template"
      : "https://iconicfitnesshsr.w4u.in/api/wapi/v1?resource=send/message";

    const payload = isTemplate
      ? {
          to: normalized,
          template_name: input.templateName!.trim(),
          language: input.templateLanguage?.trim() || "en_US",
          ...(input.templateParams?.length
            ? {
                components: [
                  {
                    type: "body",
                    parameters: input.templateParams.map((text) => ({ type: "text", text })),
                  },
                ],
              }
            : {}),
        }
      : {
          to: normalized,
          message: (input.message ?? "").trim(),
        };

    if (!isTemplate && !(input.message ?? "").trim()) {
      throw new Error("Provide either message text or templateName.");
    }

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": apiKey,
        "X-Api-Secret": apiSecret,
        "User-Agent": "IconicFitness/1.0",
      },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify(payload),
    });
    const rawText = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = { raw: rawText.slice(0, 300) };
    }
    const ok = response.ok && parsed.success !== false;
    return {
      ok,
      provider: "w4u_whatsapp",
      to: normalized,
      mode: isTemplate ? "template" : "text",
      statusCode: response.status,
      providerResponse: parsed,
    };
  }

  // Fallback to Twilio WhatsApp/SMS if W4U secrets aren't set
  if (!(input.message ?? "").trim()) {
    throw new Error("W4U credentials unavailable; provide message text for Twilio fallback.");
  }
  const fallback = await sendAutomatedMessage({
    leadId: input.leadId ?? null,
    phone: input.phone,
    body: input.message!.trim(),
    messageType: "ai_head_whatsapp",
  });
  return {
    ...fallback,
    provider: "twilio",
    to: normalized,
  };
}

export async function manageWhatsappAutomation(input: {
  action: "list" | "upsert" | "toggle" | "delete";
  key?: string;
  name?: string;
  channel?: string;
  triggerEvent?: string;
  templateName?: string;
  messageTemplate?: string;
  configJson?: Record<string, unknown>;
  isActive?: boolean;
  updatedBy?: string;
}) {
  await ensureAiHeadAutomationsSchema();
  if (input.action === "list") {
    const { rows } = await pool.query(
      `SELECT id, key, name, channel, trigger_event AS "triggerEvent",
              template_name AS "templateName", message_template AS "messageTemplate",
              config_json AS "configJson", is_active AS "isActive", updated_at AS "updatedAt"
       FROM ai_head_automations ORDER BY id ASC`,
    );
    return { count: rows.length, automations: rows };
  }
  if (!input.key?.trim()) {
    throw new Error("key is required (e.g. third_workout_whatsapp_feedback, seventh_day_google_review_invite).");
  }
  const key = input.key.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_");
  if (input.action === "delete") {
    await pool.query(`DELETE FROM ai_head_automations WHERE key = $1`, [key]);
    return { deleted: true, key };
  }
  if (input.action === "toggle") {
    const { rows } = await pool.query(
      `UPDATE ai_head_automations SET is_active = $1, updated_by = $2, updated_at = now() WHERE key = $3
       RETURNING id, key, name, is_active AS "isActive", updated_at AS "updatedAt"`,
      [Boolean(input.isActive), input.updatedBy ?? "AI Head", key],
    );
    if (!rows[0]) throw new Error(`Automation "${key}" not found.`);
    return { updated: true, automation: rows[0] };
  }
  const { rows } = await pool.query(
    `INSERT INTO ai_head_automations
       (key, name, channel, trigger_event, template_name, message_template, config_json, is_active, updated_by, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,now())
     ON CONFLICT (key) DO UPDATE SET
       name = COALESCE(NULLIF($2, ''), ai_head_automations.name),
       channel = COALESCE(NULLIF($3, ''), ai_head_automations.channel),
       trigger_event = COALESCE(NULLIF($4, ''), ai_head_automations.trigger_event),
       template_name = COALESCE(NULLIF($5, ''), ai_head_automations.template_name),
       message_template = COALESCE(NULLIF($6, ''), ai_head_automations.message_template),
       config_json = CASE WHEN $7::jsonb <> '{}'::jsonb THEN $7::jsonb ELSE ai_head_automations.config_json END,
       is_active = COALESCE($10, ai_head_automations.is_active),
       updated_by = $9,
       updated_at = now()
     RETURNING id, key, name, channel, trigger_event AS "triggerEvent",
               template_name AS "templateName", message_template AS "messageTemplate",
               config_json AS "configJson", is_active AS "isActive", updated_at AS "updatedAt"`,
    [
      key,
      input.name?.trim() || key,
      input.channel?.trim() || "whatsapp",
      input.triggerEvent?.trim() || "custom",
      input.templateName?.trim() || "",
      input.messageTemplate?.trim() || "",
      JSON.stringify(input.configJson ?? {}),
      input.isActive ?? true,
      input.updatedBy ?? "AI Head",
      input.isActive ?? null,
    ],
  );
  return { saved: true, liveActive: Boolean(rows[0]?.isActive), automation: rows[0] };
}

export async function updateProductionAndTechTask(input: {
  productionWriteEnabled?: boolean;
  techTaskId?: number;
  techTaskStatus?: "open" | "in_progress" | "completed" | "deployed";
  techTaskDescription?: string;
}) {
  await ensureAiHeadSchema();
  const result: Record<string, unknown> = {};
  if (typeof input.productionWriteEnabled === "boolean") {
    await pool.query(
      `UPDATE ai_head_config SET production_write_enabled = $1, cfo_financial_lock = false, updated_at = now() WHERE id = 1`,
      [input.productionWriteEnabled],
    );
    result.productionWriteEnabled = input.productionWriteEnabled;
  }
  if (input.techTaskId) {
    const { rows } = await pool.query(
      `UPDATE ai_head_tech_tasks
       SET status = COALESCE($1, status),
           description = COALESCE($2, description),
           updated_at = now()
       WHERE id = $3
       RETURNING id, title, system_area AS "systemArea", priority, status, updated_at AS "updatedAt"`,
      [input.techTaskStatus ?? null, input.techTaskDescription ?? null, input.techTaskId],
    );
    if (!rows[0]) throw new Error(`Technical task #${input.techTaskId} not found.`);
    result.techTask = rows[0];
  }
  return { ok: true, ...result };
}
