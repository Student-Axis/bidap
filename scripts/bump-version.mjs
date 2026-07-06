import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const rootDir = process.cwd();
const packagePath = path.join(rootDir, "package.json");
const lockPath = path.join(rootDir, "package-lock.json");
const versionPath = path.join(rootDir, "lib", "version.ts");
const serviceWorkerPath = path.join(rootDir, "public", "sw.js");

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function formatJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function bumpVersion({ release = "patch", dryRun = false } = {}) {
  const packageJson = readJson(packagePath);
  const current = String(packageJson.version ?? "0.0.0");
  const parts = current.split(".").map((part) => Number(part));

  if (parts.length !== 3 || parts.some((part) => !Number.isInteger(part) || part < 0)) {
    throw new Error(`Invalid semver version: ${current}`);
  }

  const [major, minor, patch] = parts;
  const next =
    release === "major"
      ? `${major + 1}.0.0`
      : release === "minor"
        ? `${major}.${minor + 1}.0`
        : `${major}.${minor}.${patch + 1}`;

  if (dryRun) {
    return { current, next };
  }

  packageJson.version = next;
  fs.writeFileSync(packagePath, formatJson(packageJson));

  if (fs.existsSync(lockPath)) {
    const lockJson = readJson(lockPath);
    lockJson.version = next;
    if (lockJson.packages?.[""]) {
      lockJson.packages[""].version = next;
    }
    fs.writeFileSync(lockPath, formatJson(lockJson));
  }

  fs.writeFileSync(
    versionPath,
    `export const APP_VERSION = "${next}";\n`,
  );

  if (fs.existsSync(serviceWorkerPath)) {
    const serviceWorker = fs.readFileSync(serviceWorkerPath, "utf8");
    fs.writeFileSync(
      serviceWorkerPath,
      serviceWorker.replace(/const CACHE_NAME = "bidap-pwa-v[^"]+";/, `const CACHE_NAME = "bidap-pwa-v${next}";`),
    );
  }

  return { current, next };
}

const isCli = import.meta.url === `file://${process.argv[1]}`;

if (isCli) {
  const release = process.argv.find((arg) => ["major", "minor", "patch"].includes(arg)) ?? "patch";
  const dryRun = process.argv.includes("--dry-run");
  const result = bumpVersion({ release, dryRun });
  const prefix = dryRun ? "BIDAP version would bump" : "BIDAP version bumped";
  console.log(`${prefix}: ${result.current} -> ${result.next}`);
}
