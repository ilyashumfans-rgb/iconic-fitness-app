import { Router, type IRouter, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import {
  db,
  appSettingsTable,
  uploadedImagesTable,
} from "@workspace/db";
import {
  GetAppIconSettingsResponse,
  SetAppIconSettingsBody,
  SetAppIconSettingsResponse,
} from "@workspace/api-zod";
import { requireAdmin } from "../lib/adminAuth";

const router: IRouter = Router();
const APP_ICON_KEY = "branding.appIcon";
const APP_ICON_UPLOAD_PATH = /^\/api\/storage\/db-images\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;

const SOUND_KEYS = {
  members: "notificationSound.members",
  trainers: "notificationSound.trainers",
} as const;

type Audience = keyof typeof SOUND_KEYS;

async function readSound(key: string): Promise<string | null> {
  const [row] = await db
    .select()
    .from(appSettingsTable)
    .where(eq(appSettingsTable.key, key))
    .limit(1);
  return row?.value ?? null;
}

async function readAppIcon(): Promise<string | null> {
  const [row] = await db
    .select({ value: appSettingsTable.value })
    .from(appSettingsTable)
    .where(eq(appSettingsTable.key, APP_ICON_KEY))
    .limit(1);
  return row?.value ?? null;
}

/** Public runtime branding config; clients poll this without an app release. */
router.get("/settings/app-icon", async (req: Request, res: Response): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json(GetAppIconSettingsResponse.parse({ iconUrl: await readAppIcon() }));
  } catch (error) {
    req.log.error({ err: error }, "Failed to load app icon settings");
    res.status(500).json({ error: "Failed to load app icon settings" });
  }
});

/** Admin-only upload selection; only existing DB-stored images may be activated. */
router.put(
  "/admin/settings/app-icon",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = SetAppIconSettingsBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Provide an uploaded image URL or null to reset." });
      return;
    }

    const iconUrl = parsed.data.iconUrl;
    if (iconUrl !== null) {
      const match = APP_ICON_UPLOAD_PATH.exec(iconUrl);
      if (!match) {
        res.status(400).json({ error: "Choose an image uploaded to this app." });
        return;
      }
      const [image] = await db
        .select({ mimeType: uploadedImagesTable.mimeType })
        .from(uploadedImagesTable)
        .where(eq(uploadedImagesTable.id, match[1]))
        .limit(1);
      if (!image?.mimeType.startsWith("image/")) {
        res.status(400).json({ error: "The selected upload is not an image." });
        return;
      }
    }

    try {
      await db
        .insert(appSettingsTable)
        .values({ key: APP_ICON_KEY, value: iconUrl, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: appSettingsTable.key,
          set: { value: iconUrl, updatedAt: new Date() },
        });
      res.setHeader("Cache-Control", "no-store");
      res.json(SetAppIconSettingsResponse.parse({ iconUrl }));
    } catch (error) {
      req.log.error({ err: error }, "Failed to save app icon settings");
      res.status(500).json({ error: "Failed to save app icon settings" });
    }
  },
);

/**
 * Public: which custom notification sounds are configured. The mobile app
 * fetches this and plays the audio when a notification arrives; when a value
 * is null the app keeps the phone's default notification ringtone.
 */
router.get(
  "/settings/notification-sounds",
  async (_req: Request, res: Response) => {
    try {
      const [members, trainers] = await Promise.all([
        readSound(SOUND_KEYS.members),
        readSound(SOUND_KEYS.trainers),
      ]);
      res.json({ members, trainers });
    } catch (error) {
      res.status(500).json({ error: "Failed to load notification sounds" });
    }
  },
);

/** Admin: set or clear (url=null) the custom sound for an audience. */
router.put(
  "/admin/settings/notification-sounds",
  requireAdmin,
  async (req: Request, res: Response) => {
    const { audience, url } = (req.body ?? {}) as {
      audience?: string;
      url?: string | null;
    };
    if (audience !== "members" && audience !== "trainers") {
      res.status(400).json({ error: "audience must be 'members' or 'trainers'" });
      return;
    }
    if (url !== null && url !== undefined) {
      // Only accept our own DB-stored uploads — never arbitrary external URLs.
      if (typeof url !== "string" || !url.startsWith("/api/storage/db-images/")) {
        res.status(400).json({ error: "url must be an uploaded file path" });
        return;
      }
    }
    try {
      const key = SOUND_KEYS[audience as Audience];
      const value = url ?? null;
      await db
        .insert(appSettingsTable)
        .values({ key, value, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: appSettingsTable.key,
          set: { value, updatedAt: new Date() },
        });
      const [members, trainers] = await Promise.all([
        readSound(SOUND_KEYS.members),
        readSound(SOUND_KEYS.trainers),
      ]);
      res.json({ members, trainers });
    } catch (error) {
      req.log.error({ err: error }, "Failed to save notification sound");
      res.status(500).json({ error: "Failed to save notification sound" });
    }
  },
);

export default router;
