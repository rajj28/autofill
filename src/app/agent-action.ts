"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { answer, type Said } from "@/lib/agent/workspace-chat";
import { workspaceHref } from "@/lib/workspace";
import type { AgentReply } from "@/lib/agent/workspace-agent";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { enqueueSitePublish, enqueueSourceSync } from "@/lib/queue";
import { rateLimit } from "@/lib/ratelimit";
import { requireUser } from "@/lib/session";

const CREDENTIALS = /\b(?:postgres(?:ql)?|mongodb(?:\+srv)?|mysql|mariadb|redis|rediss):\/\/[^\s@/]*:[^\s@/]*@/i;

export async function askAgentAction(message: string, history: Said[] = []): Promise<AgentReply> {
  const user = await requireUser();
  const text = typeof message === "string" ? message.trim().slice(0, 500) : "";
  if (!text) return { text: "Ask me about your work, or what to add next." };

  // A database password pasted into the chat goes no further: not to the model, not to the logs.
  if (CREDENTIALS.test(text)) {
    return {
      text: "That looks like a database connection string with a password. I didn’t keep it or send it anywhere. Connect the database on the Sources page instead: it’s stored encrypted, and I only read it.",
      actions: [{ label: "Connect database", href: workspaceHref("sources", { setup: "website" }) }],
    };
  }

  const limit = await rateLimit("workspace-agent", user.id, 30, 60);
  if (!limit.ok) return { text: `That’s a lot at once. Try again in ${limit.retryAfterSeconds} seconds.` };

  // Comes from the browser, so it is only ever context for this person's own answer.
  const earlier = (Array.isArray(history) ? history : [])
    .filter((turn) => (turn?.from === "me" || turn?.from === "agent") && typeof turn.text === "string" && !CREDENTIALS.test(turn.text))
    .slice(-6)
    .map(({ from, text }) => ({ from, text: text.slice(0, 600) }));

  return answer(user, text, earlier, {
    async scan(ids) {
      // Shown as "checking" straight away; the scan itself outlives this request.
      await prisma.sourceConnection.updateMany({
        where: { id: { in: ids }, userId: user.id },
        data: { status: "syncing", lastError: null },
      });
      after(async () => {
        const results = await Promise.allSettled(ids.map((id) => enqueueSourceSync(id, "agent")));
        for (const result of results) {
          if (result.status === "rejected") logger.warn("agent_scan_failed", { message: String(result.reason).slice(0, 200) });
        }
      });
      revalidatePath("/app", "layout");
    },
    async deliver() {
      await enqueueSitePublish(user.id, "agent");
      revalidatePath("/app", "layout");
      revalidatePath(`/p/${user.slug}`);
    },
  });
}
