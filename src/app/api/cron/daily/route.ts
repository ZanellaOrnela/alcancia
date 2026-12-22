import { dailyCron } from "@/lib/http/webhooks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  return dailyCron(req);
}
