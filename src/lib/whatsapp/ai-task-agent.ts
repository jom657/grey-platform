import { sidecarText } from "@/lib/agents/skills/sidecar-text";

export interface AiTaskResult {
  title: string;
  description: string;
  subtasks: string[];
}

interface ContextMessage {
  senderName: string;
  content: string;
  timestamp: Date;
}

const SYSTEM_PROMPT = `You are a project management assistant for a marketing agency. Your job is to analyze WhatsApp group messages and produce clear, actionable tasks in English.

You will be given a conversation thread and a specific message that was flagged for task creation. Analyze the flagged message and its surrounding context to understand the full intent.

Generate:
1. A concise task title (max 100 characters, imperative verb, e.g. "Finalize brand color palette")
2. A clear description (2–4 sentences: what needs to be done, any relevant context from the conversation, and expected outcome)
3. Subtasks ONLY if the message implies multiple distinct steps. If the task is simple and atomic, return an empty array.

Rules:
- Always respond in English regardless of the input language
- Be specific — avoid vague words like "handle", "deal with", "do something about"
- Subtask titles should also be imperative and concise (max 80 chars each)
- Maximum 6 subtasks

Respond with valid JSON only — no markdown, no explanation, just the JSON object:
{
  "title": "...",
  "description": "...",
  "subtasks": ["...", "..."]
}`;

/**
 * Extracts the first JSON object from a string. Handles models that wrap
 * their JSON in markdown fences or add a leading explanation despite the
 * system prompt asking for raw JSON.
 */
function extractJsonObject(s: string): string {
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) return fenced[1].trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start >= 0 && end > start) return s.slice(start, end + 1);
  return s.trim();
}

export async function generateTaskFromMessages(
  targetMessage: ContextMessage,
  surroundingMessages: ContextMessage[]
): Promise<AiTaskResult | null> {
  // Build readable conversation thread, marking the flagged message
  const allMessages = [...surroundingMessages].sort(
    (a, b) => a.timestamp.getTime() - b.timestamp.getTime()
  );

  const thread = allMessages
    .map((m) => {
      const time = m.timestamp.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });
      const isTarget =
        m.content === targetMessage.content &&
        m.senderName === targetMessage.senderName;
      const prefix = isTarget ? ">>> [FLAGGED FOR TASK] " : "";
      return `[${time}] ${m.senderName}: ${prefix}${m.content}`;
    })
    .join("\n");

  const userMessage = `Here is the WhatsApp group conversation:\n\n${thread}\n\nCreate a task from the message marked as [FLAGGED FOR TASK].`;

  try {
    // Claude on the sidecar (subscription); on failure the task keeps the raw message text.
    const content = await sidecarText({ label: "whatsapp-task", system: SYSTEM_PROMPT, user: userMessage });

    const parsed = JSON.parse(extractJsonObject(content)) as AiTaskResult;

    return {
      title:
        String(parsed.title ?? "").slice(0, 100) ||
        targetMessage.content.slice(0, 100),
      description: String(parsed.description ?? ""),
      subtasks: Array.isArray(parsed.subtasks)
        ? parsed.subtasks
            .map((s) => String(s).slice(0, 80))
            .filter(Boolean)
            .slice(0, 6)
        : [],
    };
  } catch (err) {
    console.error(
      "[WhatsApp AI] failed to generate task on the sidecar:",
      err
    );
    return null;
  }
}
