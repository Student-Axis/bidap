import { NextResponse } from "next/server";
import {
  APP_RELEASE_CHANNEL,
  APP_RELEASE_DATE,
  APP_VERSION,
  APP_VERSION_HISTORY,
  APP_VERSION_LABEL,
} from "@/lib/version";

export function GET() {
  return NextResponse.json({
    name: "BIDAP",
    version: APP_VERSION,
    label: APP_VERSION_LABEL,
    releasedAt: APP_RELEASE_DATE,
    channel: APP_RELEASE_CHANNEL,
    history: APP_VERSION_HISTORY,
  });
}
