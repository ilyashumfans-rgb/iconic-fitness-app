import { spawnSync } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const apiSpecRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workspaceRoot = path.resolve(apiSpecRoot, "..", "..");

const generatedFiles = [
  {
    source: "lib/api-client-react/src/generated/api.ts",
    declarations: "lib/api-client-react/dist/generated/api.d.ts",
    symbols: [
      "listBiometricDeviceCutoffHistory",
      "useListBiometricDeviceCutoffHistory",
      "listBiometricCutoffHistory",
      "useListBiometricCutoffHistory",
    ],
  },
  {
    source: "lib/api-client-react/src/generated/api.schemas.ts",
    declarations: "lib/api-client-react/dist/generated/api.schemas.d.ts",
    symbols: [
      "BiometricDeviceCutoffHistory",
      "BiometricCutoffHistoryExportRow",
      "ListBiometricCutoffHistoryParams",
    ],
  },
];

async function readText(relativePath) {
  try {
    return await readFile(path.join(workspaceRoot, relativePath), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function isOlderThan(sourcePath, destinationPath) {
  try {
    const [sourceStats, destinationStats] = await Promise.all([
      stat(path.join(workspaceRoot, sourcePath)),
      stat(path.join(workspaceRoot, destinationPath)),
    ]);
    return sourceStats.mtimeMs > destinationStats.mtimeMs;
  } catch (error) {
    if (error.code === "ENOENT") return true;
    throw error;
  }
}

function findMissingSymbols(content, symbols) {
  return symbols.filter((symbol) => !content?.includes(symbol));
}

const staleFiles = [];
for (const file of generatedFiles) {
  const source = await readText(file.source);
  const missingSourceSymbols = findMissingSymbols(source, file.symbols);
  if (missingSourceSymbols.length > 0) {
    console.error(
      `Generated API source is missing ${missingSourceSymbols.join(", ")}. ` +
        "Regenerate it with pnpm --filter @workspace/api-spec run codegen.",
    );
    process.exit(1);
  }

  const declarations = await readText(file.declarations);
  if (
    findMissingSymbols(declarations, file.symbols).length > 0 ||
    (await isOlderThan(file.source, file.declarations))
  ) {
    staleFiles.push(file);
  }
}

if (staleFiles.length > 0) {
  console.log(
    "Cutoff-history API declarations are missing or stale; rebuilding @workspace/api-client-react.",
  );
  const result = spawnSync(
    "pnpm",
    [
      "exec",
      "tsc",
      "--build",
      "lib/api-client-react/tsconfig.json",
      "--force",
    ],
    { cwd: workspaceRoot, stdio: "inherit" },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

for (const file of generatedFiles) {
  const declarations = await readText(file.declarations);
  const missingSymbols = findMissingSymbols(declarations, file.symbols);
  if (missingSymbols.length > 0) {
    console.error(
      `${file.declarations} is still missing ${missingSymbols.join(", ")} after rebuilding. ` +
        "Regenerate the API client with pnpm --filter @workspace/api-spec run codegen.",
    );
    process.exit(1);
  }
}

if (staleFiles.length === 0) {
  console.log("Cutoff-history API declarations are current.");
} else {
  console.log("Cutoff-history API declarations refreshed.");
}
