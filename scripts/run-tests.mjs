import { readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, "..");
const testsDir = join(repoRoot, "tests");

// Default to R2 zero-config fallback mode at runner startup; individual tests
// may temporarily override env vars and restore them in afterEach/finally.
delete process.env.DATABASE_URL;
delete process.env.AUTH_SECRET;
delete process.env.QUESTLINE_STORAGE;

const jiti = createJiti(import.meta.url, {
  alias: {
    "@": repoRoot,
  },
  interopDefault: true,
  moduleCache: false,
});

async function discoverTestFiles() {
  const entries = await readdir(testsDir, { withFileTypes: true });
  const allFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".test.ts"))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const cliFilters = process.argv.slice(2).filter((arg) => !arg.startsWith("-"));
  if (cliFilters.length === 0) {
    return allFiles.map((name) => join(testsDir, name));
  }

  return allFiles
    .filter((name) => cliFilters.some((filter) => name.includes(filter)))
    .map((name) => join(testsDir, name));
}

async function main() {
  const testFiles = await discoverTestFiles();
  if (testFiles.length === 0) {
    console.error("No matching *.test.ts files found in tests/.");
    process.exitCode = 1;
    return;
  }

  for (const filePath of testFiles) {
    try {
      await jiti.import(filePath);
    } catch (error) {
      console.error(`Failed to load test file: ${filePath}`);
      console.error(error);
      process.exitCode = 1;
    }
  }
}

await main();
