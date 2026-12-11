import assert from "node:assert/strict";
import { createDecipheriv } from "node:crypto";
import { test } from "node:test";
import { airpayAccessToken, airpayEncrypt, parseAirpayReturn } from "./airpay";

function decryptWithKey(
  encrypted: string,
  key: Buffer,
): Record<string, unknown> | null {
  try {
    const decipher = createDecipheriv(
      "aes-256-cbc",
      key,
      Buffer.from(encrypted.slice(0, 16), "utf8"),
    );
    const plain = Buffer.concat([
      decipher.update(Buffer.from(encrypted.slice(16), "base64")),
      decipher.final(),
    ]).toString("utf8");
    return JSON.parse(plain) as Record<string, unknown>;
  } catch {
    return null;
  }
}

test("Airpay OAuth retries with PHP-compatible short secret key", async () => {
  const envNames = [
    "AIRPAY_USERNAME",
    "AIRPAY_PASSWORD",
    "AIRPAY_SECRET_KEY",
    "AIRPAY_CLIENT_ID",
    "AIRPAY_CLIENT_SECRET",
    "AIRPAY_MERCHANT_ID",
  ];
  const originalEnv = new Map(
    envNames.map((name) => [name, process.env[name]]),
  );
  const originalFetch = globalThis.fetch;

  process.env.AIRPAY_USERNAME = "test-user";
  process.env.AIRPAY_PASSWORD = "test-password";
  process.env.AIRPAY_SECRET_KEY = "short-secret-key";
  process.env.AIRPAY_CLIENT_ID = "test-client";
  process.env.AIRPAY_CLIENT_SECRET = "test-client-secret";
  process.env.AIRPAY_MERCHANT_ID = "123456";

  const secretKey = Buffer.alloc(32);
  Buffer.from(process.env.AIRPAY_SECRET_KEY, "utf8").copy(secretKey, 0, 0, 32);
  let requests = 0;
  globalThis.fetch = async (_input, init) => {
    requests += 1;
    const form = new URLSearchParams(String(init?.body ?? ""));
    const encryptedRequest = form.get("encdata") ?? "";
    const accepted = decryptWithKey(encryptedRequest, secretKey);
    const response = accepted
      ? {
          status_code: "200",
          response_code: "00",
          status: "success",
          data: { access_token: "synthetic-access-token" },
        }
      : {
          status_code: "400",
          response_code: "903",
          status: "fail",
          message: "Invalid encrypted request",
        };
    return new Response(
      JSON.stringify({ response: airpayEncrypt(response, secretKey) }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  try {
    assert.equal(await airpayAccessToken(), "synthetic-access-token");
    assert.equal(requests, 2, "must retry using the normalized dashboard key");
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of originalEnv) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

// Independent IEEE CRC-32 implementation for synthetic gateway fixtures.
function gatewayHash(input: string): string {
  let crc = 0xffffffff;
  for (const byte of Buffer.from(input)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return ((crc ^ 0xffffffff) >>> 0).toString();
}

test("Airpay returns verify numeric transaction status, hash casing, and UPI VPA", () => {
  const names = ["AIRPAY_USERNAME", "AIRPAY_PASSWORD", "AIRPAY_MERCHANT_ID"];
  const saved = names.map((name) => process.env[name]);
  process.env.AIRPAY_USERNAME = "fixture-user";
  process.env.AIRPAY_PASSWORD = "fixture-password";
  process.env.AIRPAY_MERCHANT_ID = "123456";
  try {
    const base = {
      orderid: "123456789012",
      ap_transactionid: "987654",
      amount: "3540.00",
      transaction_payment_status: "SUCCESS",
      transaction_status: 200,
      message: "Success",
      merchant_id: "123456",
      chmod: "pg",
    };
    const hashInput = `${base.orderid}:${base.ap_transactionid}:3540.00:200:Success:123456:fixture-user`;
    for (const hashKey of ["ap_securehash", "ap_SecureHash"]) {
      const data = { ...base, [hashKey]: gatewayHash(hashInput) };
      const result = parseAirpayReturn({ encdata: airpayEncrypt({ data }) });
      assert.equal(result?.ok, true);
      assert.equal(result?.amountInr, 3540);
      assert.equal(parseAirpayReturn({
        encdata: airpayEncrypt({ data: { ...data, amount: "1.00" } }),
      }), null, "modified signed amount must be rejected");
    }
    const upi = { ...base, chmod: "upi", CUSTOMER_VPA: "fixture@upi",
      ap_securehash: gatewayHash(`${hashInput}:fixture@upi`) };
    assert.equal(parseAirpayReturn({ encdata: airpayEncrypt({ data: upi }) })?.ok, true);
    const { CUSTOMER_VPA, ...outerVpa } = upi;
    assert.equal(parseAirpayReturn({
      encdata: airpayEncrypt({ data: outerVpa }), CUSTOMERVPA: CUSTOMER_VPA,
    })?.ok, true);
    assert.equal(parseAirpayReturn({
      encdata: airpayEncrypt({ data: { ...base, ap_securehash: "invalid" } }),
    }), null);
    assert.equal(parseAirpayReturn(base), null, "unsigned plaintext remains rejected");
  } finally {
    names.forEach((name, index) => {
      if (saved[index] === undefined) delete process.env[name];
      else process.env[name] = saved[index];
    });
  }
});
