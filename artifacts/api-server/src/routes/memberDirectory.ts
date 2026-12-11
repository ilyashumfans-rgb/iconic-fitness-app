import { Router, type IRouter, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import {
  GetAdminYoactivMemberDetailQueryParams,
  GetAdminYoactivMemberDetailResponse,
  GetPartnerYoactivMemberDetailQueryParams,
  GetPartnerYoactivMemberDetailResponse,
  GetStaffYoactivMemberDetailQueryParams,
  GetStaffYoactivMemberDetailResponse,
  ListStaffYoactivTrainersQueryParams,
  ListStaffYoactivTrainersResponse,
  SetStaffYoactivTrainerPhotoParams,
  SetStaffYoactivTrainerPhotoBody,
  SetStaffYoactivTrainerPhotoResponse,
  RemoveStaffYoactivTrainerPhotoParams,
  RemoveStaffYoactivTrainerPhotoQueryParams,
  RemoveStaffYoactivTrainerPhotoResponse,
  ImportStaffYoactivMembersBody,
  ImportStaffYoactivMembersResponse,
  ImportAdminYoactivMembersBody,
  ImportAdminYoactivMembersResponse,
  ImportPartnerYoactivMembersBody,
  ImportPartnerYoactivMembersResponse,
  ListStaffYoactivMembersQueryParams,
  ListStaffYoactivMembersResponse,
  ListAdminYoactivMembersQueryParams,
  ListAdminYoactivMembersResponse,
  ListPartnerYoactivMembersQueryParams,
  ListPartnerYoactivMembersResponse,
  ExportStaffYoactivMembersQueryParams,
  ExportStaffYoactivMembersResponse,
  ExportAdminYoactivMembersQueryParams,
  ExportAdminYoactivMembersResponse,
  ExportPartnerYoactivMembersQueryParams,
  ExportPartnerYoactivMembersResponse,
  RefreshStaffYoactivMembersBody,
  RefreshStaffYoactivMembersResponse,
  RefreshAdminYoactivMembersBody,
  RefreshAdminYoactivMembersResponse,
  RefreshPartnerYoactivMembersBody,
  RefreshPartnerYoactivMembersResponse,
  ListStaffYoactivBranchesResponse,
  ListStaffLocalMembersResponse,
} from "@workspace/api-zod";
import { db, gymsTable, pool } from "@workspace/db";
import { requireAdmin } from "../lib/adminAuth";
import { requirePartner } from "../lib/partnerAuth";
import { hasStaffPermission, loadStaffOrUnauthorized, requireStaffPermission } from "../lib/staffAuth";
import {
  fetchYoactivBranchMemberDetail,
  fetchYoactivBranchTrainers,
  fetchYoactivMemberList,
  normalizeMobile,
  yoactivConfigured,
  type YoactivMemberProfile,
  type YoactivMemberRow,
} from "../lib/yoactiv";
import {
  yoactivBranchName,
  yoactivPeopleDirectoryBranchId,
} from "../lib/yoactivBranchNames";
import {
  exportBranchMembers,
  getBranchMemberDetails,
  InvalidMemberDirectoryImport,
  importBranchMemberWorkbook,
  listBranchMembers,
  refreshBranchMembers,
} from "../lib/memberDirectoryStore";
import { canPartnerAccessMemberBranch } from "../lib/memberDirectoryPolicy";
import { currentYoactivTrainersForGym } from "../lib/yoactivTrainerDirectory";
import { removeTrainerPhoto, setTrainerPhoto, trainerPhotoMap } from "../lib/trainerPhotos";
import { ensureMemberBillsTable } from "../lib/memberBills";
import { ensureSalesMemberProfilesTable } from "../lib/salesMemberProfiles";

const router: IRouter = Router();

class YoactivRefreshError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "YoactivRefreshError";
  }
}

function requestedBranchId(value: unknown): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function partnerBranchIds(partnerId: number): Promise<number[]> {
  const rows = await db
    .select({
      yoactivBranchId: gymsTable.yoactivBranchId,
      yoactivPtBranchId: gymsTable.yoactivPtBranchId,
    })
    .from(gymsTable)
    .where(eq(gymsTable.ownerPartnerId, partnerId));
  return [...new Set(rows.flatMap((row) => [row.yoactivBranchId, row.yoactivPtBranchId])
    .filter((id): id is number => !!id))];
}

async function adminBranchOptions(): Promise<Array<{
  branchId: number;
  gymId: number | null;
  branchName: string | null;
  gymLabel: string | null;
  ptBranchId: number | null;
}>> {
  const [gyms, saved] = await Promise.all([
    db.select({
      gymId: gymsTable.id,
      name: gymsTable.name,
      area: gymsTable.area,
      yoactivBranchId: gymsTable.yoactivBranchId,
      yoactivPtBranchId: gymsTable.yoactivPtBranchId,
    }).from(gymsTable),
    pool.query<{ branch_id: number }>(
      "SELECT DISTINCT branch_id FROM branch_member_directory ORDER BY branch_id",
    ),
  ]);
  const ids = new Set<number>([
    ...gyms.map((gym) => gym.yoactivBranchId).filter((id): id is number => !!id),
    ...gyms.map((gym) => gym.yoactivPtBranchId).filter((id): id is number => !!id),
    ...saved.rows.map((row) => Number(row.branch_id)),
  ]);
  const gymByBranch = new Map<number, { gymId: number; label: string }>();
  for (const gym of gyms) {
    if (gym.yoactivBranchId && !gymByBranch.has(gym.yoactivBranchId)) {
      gymByBranch.set(gym.yoactivBranchId, {
        gymId: gym.gymId,
        label: `${gym.name} (${gym.area})`,
      });
    }
  }
  for (const gym of gyms) {
    if (gym.yoactivPtBranchId && !gymByBranch.has(gym.yoactivPtBranchId)) {
      gymByBranch.set(gym.yoactivPtBranchId, {
        gymId: gym.gymId,
        label: `${gym.name} (${gym.area}) · PT Sales`,
      });
    }
  }
  return [...ids].sort((a, b) => a - b).map((branchId) => {
    const gym = gymByBranch.get(branchId);
    return {
      branchId,
      gymId: gym?.gymId ?? null,
      branchName: yoactivBranchName(branchId),
      gymLabel: gym?.label ?? null,
      ptBranchId: gyms.find((row) => row.yoactivBranchId === branchId)?.yoactivPtBranchId ?? null,
    };
  });
}

async function isKnownAdminBranch(branchId: number): Promise<boolean> {
  const options = await adminBranchOptions();
  return options.some((branch) => branch.branchId === branchId || branch.ptBranchId === branchId);
}

async function pairedMemberDirectoryBranchIds(
  branchId: number,
  partnerId?: number,
  gymId?: number,
): Promise<number[]> {
  const rows = await db
    .select({
      gymId: gymsTable.id,
      ownerPartnerId: gymsTable.ownerPartnerId,
      branchId: gymsTable.yoactivBranchId,
      ptBranchId: gymsTable.yoactivPtBranchId,
    })
    .from(gymsTable);
  const paired = rows
    .filter((row) =>
      (partnerId === undefined || row.ownerPartnerId === partnerId) &&
      (gymId === undefined || row.gymId === gymId) &&
      (row.branchId === branchId || row.ptBranchId === branchId),
    )
    .flatMap((row) => [row.branchId, row.ptBranchId])
    .filter((id): id is number => id !== null);
  return [...new Set([branchId, ...paired])];
}

async function staffBranchOption(req: Request, res: Response): Promise<{
  branchId: number;
  gymId: number | null;
  branchName: string | null;
  gymLabel: string | null;
  ptBranchId: number | null;
} | null> {
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return null;
  if (!staff.gymId) return null;
  const [gym] = await db
    .select({ id: gymsTable.id, branchId: gymsTable.yoactivBranchId, ptBranchId: gymsTable.yoactivPtBranchId })
    .from(gymsTable)
    .where(eq(gymsTable.id, staff.gymId));
  const branchId = gym?.branchId ?? gym?.ptBranchId ?? null;
  if (!branchId) return null;
  return {
    branchId,
    gymId: gym.id,
    branchName: yoactivBranchName(branchId),
    gymLabel: staff.gymName,
    ptBranchId: gym.ptBranchId,
  };
}

async function refreshBranchFromYoactiv(branchId: number): Promise<{
  memberCount: number;
  detailsRefreshed: number;
  detailsFailed: number;
}> {
  if (!yoactivConfigured()) {
    throw new YoactivRefreshError("YoActiv refresh is not configured");
  }
  // Some PT-sales accounts (notably Brookefield) don't expose a people
  // directory. Use the explicitly paired physical-studio roster while
  // requesting billing details from the PT-sales branch itself.
  const directoryBranchId = yoactivPeopleDirectoryBranchId(branchId);
  let members: YoactivMemberRow[];
  let upstreamRateLimited = false;
  try {
    members = await fetchYoactivMemberList(directoryBranchId, {
      forceRefresh: true,
      throwOnError: true,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    upstreamRateLimited = /request limit exceeded|rate limit/i.test(message);
    const savedDirectoryMembers =
      directoryBranchId !== branchId
        ? await listBranchMembers(directoryBranchId)
        : [];
    if (savedDirectoryMembers.length === 0) {
      throw new YoactivRefreshError("Could not fetch members from YoActiv");
    }
    members = savedDirectoryMembers.map((member) => ({
      memberId: member.memberId,
      name: member.name,
      mobile: member.mobile,
      email: member.email,
      status: member.status,
      photoUrl: member.photoUrl,
    }));
  }
  const detailByMemberId = new Map<number, YoactivMemberProfile>();
  const [ptBranch] = await db
    .select({ id: gymsTable.id })
    .from(gymsTable)
    .where(eq(gymsTable.yoactivPtBranchId, branchId))
    .limit(1);
  const workerCount = Math.min(ptBranch ? 4 : 8, members.length);
  let nextIndex = 0;
  let detailsFailed = 0;
  let rateLimitReached = upstreamRateLimited;
  let consecutiveDetailFailures = 0;
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      if (rateLimitReached) return;
      const index = nextIndex++;
      if (index >= members.length) return;
      const member = members[index]!;
      const mobile = normalizeMobile(member.mobile);
      if (!mobile) {
        detailsFailed++;
        continue;
      }
      try {
        const detail = await fetchYoactivBranchMemberDetail(branchId, mobile);
        if (detail?.memberId === member.memberId) {
          detailByMemberId.set(member.memberId, detail);
          consecutiveDetailFailures = 0;
        } else {
          detailsFailed++;
          consecutiveDetailFailures++;
          if (consecutiveDetailFailures >= 3) {
            rateLimitReached = true;
          }
        }
      } catch (error) {
        detailsFailed++;
        consecutiveDetailFailures++;
        const message = error instanceof Error ? error.message : "";
        if (
          /request limit exceeded|rate limit/i.test(message) ||
          consecutiveDetailFailures >= 3
        ) {
          rateLimitReached = true;
        }
      }
    }
  });
  await Promise.all(workers);
  if (rateLimitReached) {
    detailsFailed += Math.max(0, members.length - nextIndex);
  }
  const membersToSave = directoryBranchId === branchId
    ? members
    : members.filter((member) =>
        (detailByMemberId.get(member.memberId)?.memberships.length ?? 0) > 0,
      );
  const result = await refreshBranchMembers(branchId, membersToSave, detailByMemberId);
  return { ...result, detailsFailed };
}

async function parseAndCheckBranch(
  req: Request,
  res: Response,
  bodyBranchId: unknown,
  role: "admin" | "partner" | "staff",
): Promise<number | null> {
  const branchId = requestedBranchId(bodyBranchId);
  if (role === "staff") {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return null;
    if (!staff.gymId) {
      res.status(403).json({ error: "An admin must assign a branch first." });
      return null;
    }
    const [gym] = await db
      .select({ branchId: gymsTable.yoactivBranchId, ptBranchId: gymsTable.yoactivPtBranchId })
      .from(gymsTable)
      .where(eq(gymsTable.id, staff.gymId));
    const assignedBranchId = gym?.branchId ?? gym?.ptBranchId ?? null;
    if (!assignedBranchId) {
      res.status(403).json({ error: "This branch is not mapped to YoActiv." });
      return null;
    }
    if (branchId && branchId !== gym.branchId && branchId !== gym.ptBranchId) {
      res.status(403).json({ error: "Sales staff can only access their assigned branch." });
      return null;
    }
    return branchId ?? assignedBranchId;
  }
  if (!branchId) {
    res.status(400).json({ error: "branchId required" });
    return null;
  }
  if (role === "admin") {
    if (!(await isKnownAdminBranch(branchId))) {
      res.status(400).json({ error: "Unknown branch" });
      return null;
    }
    return branchId;
  }
  const owned = await partnerBranchIds(req.session.partnerId!);
  if (!canPartnerAccessMemberBranch(owned, branchId)) {
    res.status(403).json({ error: "Not allowed to access this branch" });
    return null;
  }
  return branchId;
}

router.get(
  "/staff/yoactiv/branches",
  requireStaffPermission("clients.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const branch = await staffBranchOption(req, res);
    const payload = branch ? [branch] : [];
    res.json(ListStaffYoactivBranchesResponse.parse(payload));
  },
);

router.get(
  "/staff/member-directory",
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (!hasStaffPermission(staff.permissions, "clients.manage")) {
      res.status(403).json({ error: "Member-directory access is not enabled for this account." });
      return;
    }
    if (!staff.gymId) {
      res.json([]);
      return;
    }
    await Promise.all([ensureMemberBillsTable(), ensureSalesMemberProfilesTable()]);
    const result = await pool.query(
      `WITH candidates AS (
         SELECT gym_id AS "gymId", mobile,
                COALESCE(NULLIF(trim(profile->>'name'), ''), '') AS name,
                COALESCE(NULLIF(trim(profile->>'email'), ''), '') AS email,
                NULLIF(trim(profile->>'photoUrl'), '') AS "photoUrl",
                updated_at AS "lastActivityAt", 0 AS priority
           FROM sales_member_profiles
          WHERE gym_id = $1
         UNION ALL
         SELECT gym_id, mobile, member_name, '', NULL, created_at, 1
           FROM member_bills
          WHERE gym_id = $1
         UNION ALL
         SELECT gym_id, mobile, member_name, email, NULL, created_at, 2
           FROM package_bookings
          WHERE gym_id = $1 AND status IN ('pending', 'paid')
         UNION ALL
         SELECT gym_id, mobile, member_name, '', NULL, created_at, 3
           FROM trainer_bookings
          WHERE gym_id = $1 AND status IN ('pending', 'paid')
       ), normalized AS (
         SELECT "gymId", name, email, "photoUrl", "lastActivityAt", priority,
                right(regexp_replace(COALESCE(mobile, ''), '[^0-9]', '', 'g'), 10) AS "normalizedMobile"
           FROM candidates
       ), latest AS (
         SELECT DISTINCT ON ("normalizedMobile")
                "gymId", COALESCE(NULLIF(name, ''), 'Member') AS name,
                "normalizedMobile" AS mobile, COALESCE(email, '') AS email,
                "photoUrl", "lastActivityAt"
           FROM normalized
          WHERE length("normalizedMobile") = 10
          ORDER BY "normalizedMobile", priority ASC, "lastActivityAt" DESC NULLS LAST
       )
       SELECT * FROM latest ORDER BY lower(name), mobile LIMIT 5000`,
      [staff.gymId],
    );
    res.json(ListStaffLocalMembersResponse.parse(result.rows));
  },
);

router.get(
  "/staff/yoactiv/trainers",
  requireStaffPermission("clients.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const query = ListStaffYoactivTrainersQueryParams.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: query.error.message });
      return;
    }
    const branchId = await parseAndCheckBranch(req, res, query.data.branchId, "staff");
    if (!branchId) return;
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff?.gymId) return;
    const saved = await currentYoactivTrainersForGym(staff.gymId);
    const live = yoactivConfigured()
      ? await fetchYoactivBranchTrainers(yoactivPeopleDirectoryBranchId(branchId))
      : [];
    const trainerById = new Map(live.map((trainer) => [trainer.id, trainer]));
    for (const trainer of saved) trainerById.set(trainer.id, trainer);
    const trainers = [...trainerById.values()];
    const photos = await trainerPhotoMap(trainers.map((trainer) => trainer.id));
    res.json(ListStaffYoactivTrainersResponse.parse(
      trainers.map((trainer) => ({ ...trainer, photoUrl: photos.get(trainer.id) ?? null })),
    ));
  },
);

async function staffOwnsTrainer(
  req: Request,
  res: Response,
  branchId: number,
  trainerId: string,
): Promise<boolean> {
  const allowedBranchId = await parseAndCheckBranch(req, res, branchId, "staff");
  if (!allowedBranchId) return false;
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff?.gymId) return false;
  const saved = await currentYoactivTrainersForGym(staff.gymId);
  if (saved.some((trainer) => trainer.id === trainerId)) return true;
  const live = await fetchYoactivBranchTrainers(yoactivPeopleDirectoryBranchId(allowedBranchId));
  return live.some((trainer) => trainer.id === trainerId);
}

router.put(
  "/staff/yoactiv/trainers/:trainerId/photo",
  requireStaffPermission("clients.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const params = SetStaffYoactivTrainerPhotoParams.safeParse(req.params);
    const body = SetStaffYoactivTrainerPhotoBody.safeParse(req.body);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const imageUrl = body.data.imageUrl.trim();
    if (!/^(https?:\/\/|\/)/.test(imageUrl)) {
      res.status(400).json({ error: "Upload an image or provide a valid image URL" });
      return;
    }
    if (!(await staffOwnsTrainer(req, res, body.data.branchId, params.data.trainerId))) {
      if (!res.headersSent) res.status(403).json({ error: "Not allowed" });
      return;
    }
    await setTrainerPhoto(params.data.trainerId, imageUrl);
    res.json(SetStaffYoactivTrainerPhotoResponse.parse({ ok: true }));
  },
);

router.delete(
  "/staff/yoactiv/trainers/:trainerId/photo",
  requireStaffPermission("clients.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const params = RemoveStaffYoactivTrainerPhotoParams.safeParse(req.params);
    const query = RemoveStaffYoactivTrainerPhotoQueryParams.safeParse(req.query);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!query.success) {
      res.status(400).json({ error: query.error.message });
      return;
    }
    if (!(await staffOwnsTrainer(req, res, query.data.branchId, params.data.trainerId))) {
      if (!res.headersSent) res.status(403).json({ error: "Not allowed" });
      return;
    }
    await removeTrainerPhoto(params.data.trainerId);
    res.json(RemoveStaffYoactivTrainerPhotoResponse.parse({ ok: true }));
  },
);

for (const role of ["admin", "partner", "staff"] as const) {
  const root = `/${role}/yoactiv/members`;
  const auth = role === "admin"
    ? requireAdmin
    : role === "partner"
      ? requirePartner
      : requireStaffPermission("clients.manage");

  router.get(
    root,
    auth,
    async (req: Request, res: Response): Promise<void> => {
      const rawBranchId = req.query.branchId;
      if (role === "staff" && rawBranchId !== undefined && !requestedBranchId(rawBranchId)) {
        res.status(400).json({ error: "Invalid branchId." });
        return;
      }
      const query = role === "staff"
        ? ListStaffYoactivMembersQueryParams.safeParse({
            ...(rawBranchId !== undefined ? { branchId: requestedBranchId(rawBranchId) } : {}),
          })
        : (role === "admin"
          ? ListAdminYoactivMembersQueryParams
          : ListPartnerYoactivMembersQueryParams).safeParse(req.query);
      if (!query.success) {
        res.status(400).json({ error: query.error.message });
        return;
      }
      const branchId = await parseAndCheckBranch(req, res, query.data.branchId, role);
      if (!branchId) return;
      const rows = await listBranchMembers(branchId);
      const payload = rows.map(({ memberId, name, mobile, email, status, photoUrl }) => ({
        memberId,
        name,
        mobile,
        email,
        status,
        photoUrl,
      }));
      res.json((role === "admin"
        ? ListAdminYoactivMembersResponse
        : role === "partner"
          ? ListPartnerYoactivMembersResponse
          : ListStaffYoactivMembersResponse).parse(payload));
    },
  );

  router.get(
    `${root}/export`,
    auth,
    async (req: Request, res: Response): Promise<void> => {
      const rawBranchId = req.query.branchId;
      if (role === "staff" && rawBranchId !== undefined && !requestedBranchId(rawBranchId)) {
        res.status(400).json({ error: "Invalid branchId." });
        return;
      }
      const query = role === "staff"
        ? ExportStaffYoactivMembersQueryParams.safeParse({
            ...(rawBranchId !== undefined ? { branchId: requestedBranchId(rawBranchId) } : {}),
          })
        : (role === "admin"
          ? ExportAdminYoactivMembersQueryParams
          : ExportPartnerYoactivMembersQueryParams).safeParse(req.query);
      if (!query.success) {
        res.status(400).json({ error: query.error.message });
        return;
      }
      const branchId = await parseAndCheckBranch(req, res, query.data.branchId, role);
      if (!branchId) return;
      const payload = await exportBranchMembers(branchId);
      res.json((role === "admin"
        ? ExportAdminYoactivMembersResponse
        : role === "partner"
          ? ExportPartnerYoactivMembersResponse
          : ExportStaffYoactivMembersResponse).parse(payload));
    },
  );

  router.post(
    `${root}/refresh`,
    auth,
    async (req: Request, res: Response): Promise<void> => {
      const body = (role === "admin"
        ? RefreshAdminYoactivMembersBody
        : role === "partner"
          ? RefreshPartnerYoactivMembersBody
          : RefreshStaffYoactivMembersBody).safeParse(req.body);
      if (!body.success) {
        res.status(400).json({ error: body.error.message });
        return;
      }
      const branchId = await parseAndCheckBranch(req, res, body.data.branchId, role);
      if (!branchId) return;
      try {
        const payload = await refreshBranchFromYoactiv(branchId);
        res.json((role === "admin"
          ? RefreshAdminYoactivMembersResponse
          : role === "partner"
            ? RefreshPartnerYoactivMembersResponse
            : RefreshStaffYoactivMembersResponse).parse(payload));
      } catch (error) {
        req.log.error({ err: error, branchId }, "Member directory refresh failed");
        res.status(error instanceof YoactivRefreshError ? 502 : 500).json({
          error: error instanceof YoactivRefreshError
            ? error.message
            : "Member directory refresh failed",
        });
      }
    },
  );

  router.post(
    `${root}/import`,
    auth,
    async (req: Request, res: Response): Promise<void> => {
      const parsed = (role === "admin"
        ? ImportAdminYoactivMembersBody
        : role === "partner"
          ? ImportPartnerYoactivMembersBody
          : ImportStaffYoactivMembersBody).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.message });
        return;
      }
      for (const member of parsed.data.members) {
        if (!Number.isSafeInteger(member.memberId) || member.memberId <= 0) {
          res.status(400).json({ error: "Member IDs must be positive whole numbers" });
          return;
        }
        if (!member.name?.trim() && !member.mobile?.trim()) {
          res.status(400).json({ error: `Member ${member.memberId} needs a name or mobile number` });
          return;
        }
        const photoUrl = member.photoUrl?.trim() ?? "";
        if (photoUrl && !/^(https?:\/\/|\/api\/storage\/db-images\/\d+$)/i.test(photoUrl)) {
          res.status(400).json({ error: `Invalid photo URL for member ${member.memberId}` });
          return;
        }
      }
      if (parsed.data.memberships.some((membership) =>
        !Number.isSafeInteger(membership.memberId) || membership.memberId <= 0,
      )) {
        res.status(400).json({ error: "Plan history member IDs must be positive whole numbers" });
        return;
      }
      const branchId = await parseAndCheckBranch(req, res, parsed.data.branchId, role);
      if (!branchId) return;
      const importBranchIds = new Set([branchId]);
      const requestedImportBranches = new Set(
        [...parsed.data.members, ...parsed.data.memberships].map((row) => row.branchId),
      );
      for (const requestedImportBranchId of requestedImportBranches) {
        const allowedBranchId = await parseAndCheckBranch(req, res, requestedImportBranchId, role);
        if (!allowedBranchId) return;
        importBranchIds.add(allowedBranchId);
      }
      try {
        const result = await importBranchMemberWorkbook({
          ...parsed.data,
          branchId,
          branchIds: [...importBranchIds],
        });
        const payload = { ok: true, ...result };
        res.json((role === "admin"
          ? ImportAdminYoactivMembersResponse
          : role === "partner"
            ? ImportPartnerYoactivMembersResponse
            : ImportStaffYoactivMembersResponse).parse(payload));
      } catch (error) {
        if (error instanceof InvalidMemberDirectoryImport) {
          res.status(400).json({ error: error.message });
          return;
        }
        req.log.error({ err: error, branchId }, "Member workbook import failed");
        res.status(500).json({ error: "Member workbook import failed. No changes were saved." });
      }
    },
  );

  router.get(
    `${root}/detail`,
    auth,
    async (req: Request, res: Response): Promise<void> => {
      const query = (role === "admin"
        ? GetAdminYoactivMemberDetailQueryParams
        : role === "staff"
          ? GetStaffYoactivMemberDetailQueryParams
          : GetPartnerYoactivMemberDetailQueryParams).safeParse(req.query);
      if (!query.success) {
        res.status(400).json({ error: query.error.message });
        return;
      }
      let branchId: number | undefined;
      if (role === "staff" || query.data.branchId !== undefined) {
        const checkedBranchId = await parseAndCheckBranch(req, res, query.data.branchId, role);
        if (checkedBranchId === null) return;
        branchId = checkedBranchId;
      }
      if (role === "partner" && branchId === undefined) {
        res.status(400).json({ error: "branchId required" });
        return;
      }
      const staff = role === "staff" ? await loadStaffOrUnauthorized(req, res) : null;
      if (role === "staff" && !staff) return;
      const memberId = query.data.memberId;
      const mobile = String(query.data.mobile ?? "").trim();
      if (!memberId && !normalizeMobile(mobile)) {
        res.status(400).json({ error: "mobile or memberId required" });
        return;
      }
      const detail = await getBranchMemberDetails({
        ...(branchId !== undefined
          ? {
              branchIds: await pairedMemberDirectoryBranchIds(
                branchId,
                role === "partner" ? req.session.partnerId : undefined,
                role === "staff" ? staff?.gymId ?? undefined : undefined,
              ),
            }
          : {}),
        ...(memberId !== undefined ? { memberId } : {}),
        ...(mobile ? { mobile } : {}),
      });
      res.json((role === "admin"
        ? GetAdminYoactivMemberDetailResponse
        : role === "staff"
          ? GetStaffYoactivMemberDetailResponse
          : GetPartnerYoactivMemberDetailResponse).parse(detail));
    },
  );
}

export default router;
