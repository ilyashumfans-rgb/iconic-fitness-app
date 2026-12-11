import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import {
  getListBiometricCutoffHistoryQueryOptions,
  type ListBiometricCutoffHistoryParams,
} from "@workspace/api-client-react";
import { buildCutoffHistoryRows } from "./biometricCutoffExport";

test("cutoff-history filter changes keep requests and cached results matched", async () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const originalFetch = globalThis.fetch;
  const requestedUrls: string[] = [];
  let nextId = 1;

  globalThis.fetch = async (input) => {
    const requestUrl = input instanceof Request ? input.url : input.toString();
    requestedUrls.push(requestUrl);
    const params = new URL(requestUrl, "http://localhost").searchParams;
    const branchId = params.get("branchId") ?? "all";
    const deviceIds = params.get("deviceIds") ?? "all";
    const from = params.get("from");
    const to = params.get("to");

    return new Response(
      JSON.stringify([
        {
          id: nextId++,
          branchName: `Branch ${branchId}`,
          deviceId: Number(deviceIds.split(",")[0]) || 1,
          deviceName: `Device ${deviceIds}`,
          serialNumber: `SERIAL-${deviceIds}`,
          previousImportFromDate: null,
          importFromDate: from ?? to,
          changedByAdminId: 42,
          changedByAdminName: `Date range ${from ?? "any"} to ${to ?? "any"}`,
          changedAt: "2026-10-10T00:00:00.000Z",
        },
      ]),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const filters: ListBiometricCutoffHistoryParams[] = [
    { branchId: 3, deviceIds: "7", from: "2026-10-01", to: "2026-10-31" },
    { branchId: 4, deviceIds: "7", from: "2026-10-01", to: "2026-10-31" },
    { branchId: 3, deviceIds: "8", from: "2026-10-01", to: "2026-10-31" },
    { branchId: 3, deviceIds: "7", from: "2026-10-02", to: "2026-10-31" },
    { branchId: 3, deviceIds: "7", from: "2026-10-01", to: "2026-10-30" },
  ];

  try {
    const results = await Promise.all(
      filters.map((params) =>
        queryClient.fetchQuery(
          getListBiometricCutoffHistoryQueryOptions(params, {
            request: { credentials: "include" },
          }),
        ),
      ),
    );

    assert.equal(
      new Set(requestedUrls).size,
      filters.length,
      "each filter combination should make its own request",
    );
    assert.equal(
      queryClient.getQueryCache().getAll().length,
      filters.length,
      "each filter combination should have its own cache entry",
    );

    filters.forEach((params, index) => {
      const result = results[index]!;
      const queryKey =
        getListBiometricCutoffHistoryQueryOptions(params).queryKey;
      const cachedResult = queryClient.getQueryData<typeof result>(queryKey);

      assert.deepEqual(cachedResult, result);
      assert.equal(result[0]?.branchName, `Branch ${params.branchId}`);
      assert.equal(result[0]?.deviceName, `Device ${params.deviceIds}`);
      assert.equal(
        result[0]?.changedByAdminName,
        `Date range ${params.from} to ${params.to}`,
      );

      const renderedRows = buildCutoffHistoryRows(
        result,
        "selected filters",
        "now",
        (value) => value,
      );
      assert.equal(renderedRows[3]?.[0], `Branch ${params.branchId}`);
      assert.equal(renderedRows[3]?.[1], `Device ${params.deviceIds}`);
    });
  } finally {
    globalThis.fetch = originalFetch;
    queryClient.clear();
  }
});
