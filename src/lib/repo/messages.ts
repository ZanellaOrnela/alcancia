import { desc } from "drizzle-orm";
import type { Db } from "../db/client";
import { messages } from "../db/schema";

export async function logMessage(db: Db, channel: "whatsapp" | "chat", direction: "in" | "out", body: string) {
  await db.insert(messages).values({ channel, direction, body: body.slice(0, 4000) });
}

export async function recentMessages(db: Db, limit = 60) {
  const list = await db.select().from(messages).orderBy(desc(messages.createdAt), desc(messages.id)).limit(limit);
  return list.reverse();
}
