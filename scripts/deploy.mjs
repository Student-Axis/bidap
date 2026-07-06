import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";

import { bumpVersion } from "./bump-version.mjs";

const rootDir = process.cwd();
const trackedFiles = [
  path.join(rootDir, "package.json"),
  path.join(rootDir, "package-lock.json"),
  path.join(rootDir, "lib", "version.ts"),
  path.join(rootDir, "public", "sw.js"),
];

function snapshotFiles() {
  return new Map(
    trackedFiles.map((filePath) => [
      filePath,
      fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : null,
    ]),
  );
}

function restoreFiles(snapshot) {
  for (const [filePath, content] of snapshot.entries()) {
    if (content === null) {
      if (fs.existsSync(filePath)) {
        fs.rmSync(filePath);
      }
      continue;
    }
    fs.writeFileSync(filePath, content);
  }
}

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: rootDir,
    stdio: "inherit",
    shell: process.platform === "win32",
  });

  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed`);
  }
}

const snapshot = snapshotFiles();

try {
  run("npm", ["run", "lint"]);
  run("npx", ["tsc", "--noEmit"]);
  const result = bumpVersion({ release: "patch" });
  console.log(`BIDAP deploy version: ${result.current} -> ${result.next}`);
  run("npm", ["run", "build"]);
} catch (error) {
  restoreFiles(snapshot);
  console.error(error instanceof Error ? error.message : error);
  console.error("Deploy failed. Version files were restored.");
  process.exit(1);
}
