export interface ModerationResult {
  allowed: boolean;
  reason?: string;
}

const BLOCKLIST = (process.env.MINDIT_MODERATION_BLOCKLIST ?? "")
  .split(",")
  .map((term) => term.trim().toLowerCase())
  .filter(Boolean);

/**
 * input moderation hook. the default is a tiny blocklist so self-hosters have
 * something safe out of the box. swap the body for openai moderation, llama
 * guard, or your own classifier without touching callers.
 */
export function moderateInput(text: string): ModerationResult {
  const normalized = text.toLowerCase();
  if (BLOCKLIST.some((term) => normalized.includes(term))) {
    return {
      allowed: false,
      reason: "this message trips the moderation filter configured for this deployment.",
    };
  }
  return { allowed: true };
}
