import { and, eq, sql } from "drizzle-orm";
import {
  adminsTable,
  biometricDevicesTable,
  db,
  notificationsTable,
} from "@workspace/db";
import { logger } from "./logger";

export const BIOMETRIC_OFFLINE_ALERT_AFTER_MS = 15 * 60_000;
const CHECK_INTERVAL_MS = 60_000;
const ALERT_TITLE = "Biometric device offline";
const RECOVERED_TITLE = "Biometric device recovered";
const DISABLED_TITLE = "Biometric device monitoring paused";
const ALERT_LINK = "/admin/biometric";

type Device = Pick<
  typeof biometricDevicesTable.$inferSelect,
  "id" | "name" | "serialNumber" | "enabled" | "lastSeenAt"
>;

function offlineBody(device: Device, lastSeenAt: Date): string {
  return `${device.name} (${device.serialNumber}) has not reported for at least 15 minutes. Last contact: ${lastSeenAt.toISOString()}.`;
}

function resolvedBody(device: Device, disabled: boolean): string {
  return disabled
    ? `${device.name} (${device.serialNumber}) is disabled. Monitoring has stopped.`
    : `${device.name} (${device.serialNumber}) is reporting again.`;
}

async function syncDeviceAlert(device: Device, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    const batchId = `biometric-device-offline:${device.id}`;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${batchId}))`);

    const rows = await tx
      .select({
        id: notificationsTable.id,
        recipientId: notificationsTable.recipientId,
        title: notificationsTable.title,
      })
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.recipientType, "admin"),
          eq(notificationsTable.batchId, batchId),
        ),
      );
    const isAlertActive = rows.some((row) => row.title === ALERT_TITLE);
    const isOffline = device.enabled
      && device.lastSeenAt !== null
      && now.getTime() - device.lastSeenAt.getTime() >= BIOMETRIC_OFFLINE_ALERT_AFTER_MS;

    if (isOffline && device.lastSeenAt) {
      const admins = await tx.select({ id: adminsTable.id }).from(adminsTable);
      const existingRecipients = new Set(rows.map((row) => row.recipientId));
      const missingAdmins = admins.filter((admin) => !existingRecipients.has(admin.id));

      if (isAlertActive) {
        if (missingAdmins.length) {
          await tx.insert(notificationsTable).values(missingAdmins.map((admin) => ({
            recipientType: "admin",
            recipientId: admin.id,
            title: ALERT_TITLE,
            body: offlineBody(device, device.lastSeenAt!),
            link: ALERT_LINK,
            batchId,
          })));
        }
        return;
      }

      if (rows.length) {
        await tx
          .update(notificationsTable)
          .set({
            title: ALERT_TITLE,
            body: offlineBody(device, device.lastSeenAt),
            link: ALERT_LINK,
            readAt: null,
            createdAt: now,
          })
          .where(
            and(
              eq(notificationsTable.recipientType, "admin"),
              eq(notificationsTable.batchId, batchId),
            ),
          );
      }
      if (missingAdmins.length) {
        await tx.insert(notificationsTable).values(missingAdmins.map((admin) => ({
          recipientType: "admin",
          recipientId: admin.id,
          title: ALERT_TITLE,
          body: offlineBody(device, device.lastSeenAt!),
          link: ALERT_LINK,
          batchId,
        })));
      }
      return;
    }

    if (isAlertActive) {
      await tx
        .update(notificationsTable)
        .set({
          title: device.enabled ? RECOVERED_TITLE : DISABLED_TITLE,
          body: resolvedBody(device, !device.enabled),
          readAt: now,
        })
        .where(
          and(
            eq(notificationsTable.recipientType, "admin"),
            eq(notificationsTable.batchId, batchId),
            eq(notificationsTable.title, ALERT_TITLE),
          ),
        );
    }
  });
}

/**
 * Maintain one notification row per administrator and device. The stable
 * batch ID and transaction lock let this be safely run by multiple API
 * processes without sending repeated alerts.
 */
export async function syncBiometricOfflineAlerts(now = new Date()): Promise<void> {
  const devices = await db
    .select({
      id: biometricDevicesTable.id,
      name: biometricDevicesTable.name,
      serialNumber: biometricDevicesTable.serialNumber,
      enabled: biometricDevicesTable.enabled,
      lastSeenAt: biometricDevicesTable.lastSeenAt,
    })
    .from(biometricDevicesTable);

  for (const device of devices) {
    await syncDeviceAlert(device, now);
  }
}

let started = false;

export function startBiometricOfflineAlertScheduler(): void {
  if (started || process.env.NODE_ENV === "test") return;
  started = true;
  const tick = () => {
    void syncBiometricOfflineAlerts().catch((err) => {
      logger.warn({ err }, "biometric offline alert check failed");
    });
  };
  setTimeout(tick, 5_000).unref();
  setInterval(tick, CHECK_INTERVAL_MS).unref();
}
