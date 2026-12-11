import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import {
  db,
  pool,
  biometricDeliveryOutboxTable,
  biometricDevicesTable,
  biometricEventsTable,
  gymsTable,
} from "@workspace/db";
import { createBiometricRouter } from "../routes/biometric";
import { newConnectorKey, validConnectorKey } from "./biometric";
import { drainBiometricDeliveryQueue } from "./biometricDelivery";
import { ensureBiometricDeliverySchema } from "./biometricDeliverySchema";

const skip = !process.env.DATABASE_URL || process.env.NODE_ENV === "production";

async function listen(server: Server): Promise<string> {
  server.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

async function readRequestBody(request: import("node:http").IncomingMessage): Promise<string> {
  let body = "";
  for await (const chunk of request) body += chunk.toString();
  return body;
}

test("mock ADMS gateway forwards responses and recovers durable dual delivery", {
  skip,
}, async () => {
  await ensureBiometricDeliverySchema(pool);
  const [gym] = await db.select({ id: gymsTable.id }).from(gymsTable).limit(1);
  assert.ok(gym, "Development fixture needs one branch");

  const serialNumber = `MOCK-${randomUUID()}`.toUpperCase();
  const { key, hash } = newConnectorKey();
  const [device] = await db.insert(biometricDevicesTable).values({
    serialNumber,
    gymId: gym.id,
    name: "Synthetic gateway test",
    model: "F18",
    direction: "device",
    keyHash: hash,
  }).returning({ id: biometricDevicesTable.id });
  assert.ok(device);
  const [storedDevice] = await db.select({
    serialNumber: biometricDevicesTable.serialNumber,
    enabled: biometricDevicesTable.enabled,
    keyHash: biometricDevicesTable.keyHash,
  }).from(biometricDevicesTable).where(eq(biometricDevicesTable.id, device.id));
  assert.ok(storedDevice);
  assert.equal(storedDevice.serialNumber, serialNumber);
  assert.equal(storedDevice.enabled, true);
  assert.equal(validConnectorKey(key, storedDevice.keyHash), true);

  const previousEnv = {
    BIOMETRIC_YOACTIV_ADMS_BASE_URL: process.env.BIOMETRIC_YOACTIV_ADMS_BASE_URL,
    BIOMETRIC_YOACTIV_DELIVERY_URL: process.env.BIOMETRIC_YOACTIV_DELIVERY_URL,
    BIOMETRIC_CRM_DELIVERY_URL: process.env.BIOMETRIC_CRM_DELIVERY_URL,
  };
  let upstreamServer: Server | undefined;
  let yoactivServer: Server | undefined;
  let crmServer: Server | undefined;
  let receiverServer: Server | undefined;

  const destinationState = {
    yoactivAttemptsByKey: new Map<string, number>(),
    crmAttemptsByKey: new Map<string, number>(),
    yoactivAcceptedKeys: new Set<string>(),
    crmAcceptedKeys: new Set<string>(),
    yoactivRetryKeys: [] as string[],
    crmRetryKeys: [] as string[],
  };

  try {
    upstreamServer = createServer(async (req, res) => {
      await readRequestBody(req);
      if (req.url === `/iclock/cdata?SN=${serialNumber}&options=all`) {
        res.writeHead(202, { "content-type": "text/plain; charset=utf-8", "x-mock-response": "handshake" });
        res.end("MOCK HANDSHAKE RESPONSE\n");
        return;
      }
      if (req.url === `/iclock/getrequest?SN=${serialNumber}`) {
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "x-mock-response": "command-poll" });
        res.end("C:MOCK-COMMAND-17:VerifyFingerprint\n");
        return;
      }
      res.writeHead(404).end("Unexpected mock upstream request.");
    });
    const upstreamUrl = await listen(upstreamServer);

    const makeDestination = (name: "yoactiv" | "crm") => createServer(async (req, res) => {
      const body = await readRequestBody(req);
      assert.equal(req.method, "POST");
      assert.equal(req.headers["content-type"], "application/json");
      const keyHeader = req.headers["idempotency-key"];
      assert.equal(typeof keyHeader, "string");
      const keyValue = String(keyHeader);
      const state = name === "yoactiv" ? destinationState.yoactivAcceptedKeys : destinationState.crmAcceptedKeys;
      const attemptsByKey = name === "yoactiv" ? destinationState.yoactivAttemptsByKey : destinationState.crmAttemptsByKey;
      const retryKeys = name === "yoactiv" ? destinationState.yoactivRetryKeys : destinationState.crmRetryKeys;
      const attempts = (attemptsByKey.get(keyValue) ?? 0) + 1;
      attemptsByKey.set(keyValue, attempts);
      retryKeys.push(keyValue);
      const payload = JSON.parse(body) as { memberCode: string; dedupKey: string; verificationMethod: string | null };
      assert.equal(payload.dedupKey, keyValue);
      assert.equal("faceTemplate" in payload, false);

      // The first event commits at YoActiv but loses the response; CRM accepts
      // it. A second event flips the failure so CRM recovers independently.
      if (name === "yoactiv" && payload.memberCode === "MOCK-0007" && attempts === 1) {
        state.add(keyValue);
        res.writeHead(503, { "content-type": "text/plain" }).end("Response lost after mock commit.");
        return;
      }
      if (name === "crm" && payload.memberCode === "MOCK-0008" && attempts === 1) {
        res.writeHead(503, { "content-type": "text/plain" }).end("Temporary mock CRM outage.");
        return;
      }
      state.add(keyValue);
      res.writeHead(200, { "content-type": "application/json" }).end('{"accepted":true}');
    });

    yoactivServer = makeDestination("yoactiv");
    crmServer = makeDestination("crm");
    const yoactivUrl = await listen(yoactivServer);
    const crmUrl = await listen(crmServer);
    process.env.BIOMETRIC_YOACTIV_ADMS_BASE_URL = upstreamUrl;
    process.env.BIOMETRIC_YOACTIV_DELIVERY_URL = `${yoactivUrl}/attendance`;
    process.env.BIOMETRIC_CRM_DELIVERY_URL = `${crmUrl}/attendance`;

    const startReceiver = async () => {
      const app = express();
      app.set("trust proxy", 1);
      app.use("/biometric/adms", express.text({ type: ["text/plain", "application/octet-stream"], limit: "256kb" }));
      app.use(express.json({ limit: "256kb" }));
      app.use(express.urlencoded({ extended: true }));
      app.use((req, res, next) => {
        if (req.get("x-simulate-lost-ack") === "yes") {
          const send = res.send.bind(res);
          res.send = ((body?: unknown) => {
            res.socket?.destroy();
            return send(body as string);
          }) as typeof res.send;
        }
        next();
      });
      app.use(createBiometricRouter((_req, _res, next) => next()));
      const server = createServer(app);
      const url = await listen(server);
      return { server, url };
    };
    let activeReceiver = await startReceiver();
    receiverServer = activeReceiver.server;

    const admsPath = `/biometric/adms/${key}/iclock`;
    const forwardedHandshake = await fetch(
      `${activeReceiver.url}${admsPath}/cdata?SN=${serialNumber}&options=all`,
      { headers: { "x-forwarded-proto": "https" } },
    );
    const handshakeBody = await forwardedHandshake.text();
    assert.equal(forwardedHandshake.status, 202, handshakeBody);
    assert.equal(forwardedHandshake.headers.get("x-mock-response"), "handshake");
    assert.equal(handshakeBody, "MOCK HANDSHAKE RESPONSE\n");

    const forwardedPoll = await fetch(
      `${activeReceiver.url}${admsPath}/getrequest?SN=${serialNumber}`,
      { headers: { "x-forwarded-proto": "https" } },
    );
    assert.equal(forwardedPoll.status, 200);
    assert.equal(forwardedPoll.headers.get("x-mock-response"), "command-poll");
    assert.equal(await forwardedPoll.text(), "C:MOCK-COMMAND-17:VerifyFingerprint\n");

    const upload = (
      memberCode = "MOCK-0007",
      localTime = "2025-08-19 10:11:12",
      loseAck = false,
    ) => fetch(`${activeReceiver.url}${admsPath}/cdata?SN=${serialNumber}&table=ATTLOG`, {
      method: "POST",
      headers: {
        "content-type": "text/plain",
        "x-forwarded-proto": "https",
        ...(loseAck ? { "x-simulate-lost-ack": "yes" } : {}),
      },
      body: `${memberCode}\t${localTime}\t0\tfingerprint\t0\t0\t0`,
    });
    await assert.rejects(
      upload("MOCK-0007", "2025-08-19 10:11:12", true),
      "the test client should lose the first terminal acknowledgement",
    );

    const [storedEvent] = await db.select({ id: biometricEventsTable.id })
      .from(biometricEventsTable).where(eq(biometricEventsTable.deviceId, device.id));
    assert.ok(storedEvent, "The event and outbox commit must survive a lost terminal acknowledgement");

    const ack = await upload("MOCK-0007", "2025-08-19 10:11:12");
    assert.equal(ack.status, 200);
    assert.equal(await ack.text(), "OK: 1");

    const queuedBeforeDelivery = await db.select({
      destination: biometricDeliveryOutboxTable.destination,
      status: biometricDeliveryOutboxTable.status,
      attempts: biometricDeliveryOutboxTable.attempts,
    }).from(biometricDeliveryOutboxTable)
      .where(eq(biometricDeliveryOutboxTable.eventId, storedEvent.id));
    assert.deepEqual(queuedBeforeDelivery.map((row) => row.destination).sort(), ["crm", "yoactiv"]);
    assert.ok(queuedBeforeDelivery.every((row) => row.status === "pending" && row.attempts === 0));

    // Simulate a service restart while both destination jobs are still stored.
    await close(activeReceiver.server);
    activeReceiver = await startReceiver();
    receiverServer = activeReceiver.server;

    const firstDrain = await drainBiometricDeliveryQueue({ now: new Date(Date.now() + 2_000) });
    assert.deepEqual(firstDrain, { claimed: 2, delivered: 1, retried: 1 });
    assert.equal(destinationState.yoactivAcceptedKeys.size, 1, "The YoActiv mock committed even though its response was lost.");
    const afterFailures = await db.select({
      destination: biometricDeliveryOutboxTable.destination,
      status: biometricDeliveryOutboxTable.status,
      attempts: biometricDeliveryOutboxTable.attempts,
    }).from(biometricDeliveryOutboxTable)
      .where(eq(biometricDeliveryOutboxTable.eventId, storedEvent.id));
    assert.deepEqual(
      afterFailures.map((row) => [row.destination, row.status, row.attempts]).sort(),
      [["crm", "delivered", 1], ["yoactiv", "pending", 1]],
    );

    const recoveredDrain = await drainBiometricDeliveryQueue({ now: new Date(Date.now() + 60_000) });
    assert.deepEqual(recoveredDrain, { claimed: 1, delivered: 1, retried: 0 });
    const firstEventDelivered = await db.select({
      destination: biometricDeliveryOutboxTable.destination,
      status: biometricDeliveryOutboxTable.status,
      attempts: biometricDeliveryOutboxTable.attempts,
    }).from(biometricDeliveryOutboxTable)
      .where(eq(biometricDeliveryOutboxTable.eventId, storedEvent.id));
    assert.ok(firstEventDelivered.every((row) => row.status === "delivered"));

    const secondAck = await upload("MOCK-0008", "2025-08-19 10:12:13");
    assert.equal(secondAck.status, 200);
    assert.equal(await secondAck.text(), "OK: 1");
    const [secondEvent] = await db.select({ id: biometricEventsTable.id })
      .from(biometricEventsTable)
      .where(eq(biometricEventsTable.memberCode, "MOCK-0008"))
      .orderBy(biometricEventsTable.id);
    assert.ok(secondEvent);
    const crmFailure = await drainBiometricDeliveryQueue({ now: new Date(Date.now() + 120_000) });
    assert.deepEqual(crmFailure, { claimed: 2, delivered: 1, retried: 1 });
    const secondEventAfterFailure = await db.select({
      destination: biometricDeliveryOutboxTable.destination,
      status: biometricDeliveryOutboxTable.status,
      attempts: biometricDeliveryOutboxTable.attempts,
    }).from(biometricDeliveryOutboxTable)
      .where(eq(biometricDeliveryOutboxTable.eventId, secondEvent.id));
    assert.deepEqual(
      secondEventAfterFailure.map((row) => [row.destination, row.status, row.attempts]).sort(),
      [["crm", "pending", 1], ["yoactiv", "delivered", 1]],
    );
    assert.deepEqual(
      await drainBiometricDeliveryQueue({ now: new Date(Date.now() + 180_000) }),
      { claimed: 1, delivered: 1, retried: 0 },
    );

    const secondEventDelivered = await db.select({
      status: biometricDeliveryOutboxTable.status,
    }).from(biometricDeliveryOutboxTable)
      .where(eq(biometricDeliveryOutboxTable.eventId, secondEvent.id));
    assert.ok(secondEventDelivered.every((row) => row.status === "delivered"));
    assert.equal(destinationState.yoactivAcceptedKeys.size, 2);
    assert.equal(destinationState.crmAcceptedKeys.size, 2);
    assert.equal(destinationState.yoactivAttemptsByKey.get(destinationState.yoactivRetryKeys[0]!), 2);
    assert.equal(destinationState.crmAttemptsByKey.get(destinationState.crmRetryKeys.at(-1)!), 2);

    // A terminal retry after a lost acknowledgement must not create another
    // attendance row or another pair of destination jobs.
    const terminalRetry = await upload("MOCK-0007", "2025-08-19 10:11:12");
    assert.equal(terminalRetry.status, 200);
    assert.equal(await terminalRetry.text(), "OK: 1");
    assert.equal((await db.select({ id: biometricEventsTable.id }).from(biometricEventsTable)
      .where(eq(biometricEventsTable.deviceId, device.id))).length, 2);
    assert.equal((await db.select({ id: biometricDeliveryOutboxTable.id }).from(biometricDeliveryOutboxTable)
      .where(inArray(biometricDeliveryOutboxTable.eventId, [storedEvent.id, secondEvent.id]))).length, 4);
    assert.deepEqual(
      await drainBiometricDeliveryQueue({ now: new Date(Date.now() + 3_600_000) }),
      { claimed: 0, delivered: 0, retried: 0 },
    );
  } finally {
    if (receiverServer) await close(receiverServer);
    if (upstreamServer) await close(upstreamServer);
    if (yoactivServer) await close(yoactivServer);
    if (crmServer) await close(crmServer);
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    const testEvents = await db.select({ id: biometricEventsTable.id })
      .from(biometricEventsTable).where(eq(biometricEventsTable.deviceId, device.id));
    if (testEvents.length > 0) {
      await db.delete(biometricDeliveryOutboxTable)
        .where(inArray(biometricDeliveryOutboxTable.eventId, testEvents.map((event) => event.id)));
    }
    await db.delete(biometricEventsTable).where(eq(biometricEventsTable.deviceId, device.id));
    await db.delete(biometricDevicesTable).where(eq(biometricDevicesTable.id, device.id));
  }
});
