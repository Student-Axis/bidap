import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const rootDir = process.cwd();
const nodeEnv = process.env.NODE_ENV || "production";
const envFiles = [
  ".env",
  `.env.${nodeEnv}`,
  ".env.local",
  `.env.${nodeEnv}.local`,
];

const requiredVariables = [
  "DATABASE_URL",
  "GEMINI_API_KEY",
  "NEXT_PUBLIC_FIREBASE_API_KEY",
  "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN",
  "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
  "NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET",
  "NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID",
  "NEXT_PUBLIC_FIREBASE_APP_ID",
];

function stripQuotes(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith("\"") && trimmed.endsWith("\"")) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
}

function loadEnvFile(fileName) {
  const filePath = path.join(rootDir, fileName);
  if (!fs.existsSync(filePath)) return;

  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const normalizedLine = line.startsWith("export ") ? line.slice(7).trim() : line;
    const equalsIndex = normalizedLine.indexOf("=");
    if (equalsIndex < 1) continue;

    const key = normalizedLine.slice(0, equalsIndex).trim();
    const value = stripQuotes(normalizedLine.slice(equalsIndex + 1));

    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

envFiles.forEach(loadEnvFile);

const missingVariables = requiredVariables.filter((key) => !process.env[key]?.trim());

if (missingVariables.length > 0) {
  console.error("Missing required environment variables:");
  missingVariables.forEach((key) => console.error(`- ${key}`));
  process.exit(1);
}

console.log("Environment config ok");
