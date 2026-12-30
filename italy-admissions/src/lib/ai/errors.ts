/** AI interruption classes from the checkpoint-and-resume design (A–D). */
export type AIErrorClass = "token_limit" | "rate_limit" | "quota" | "auth" | "other";

export class AIProcessingError extends Error {
  constructor(
    message: string,
    public readonly errorClass: AIErrorClass,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "AIProcessingError";
  }
}

export function classifyAIError(error: unknown): AIProcessingError {
  if (error instanceof AIProcessingError) return error;

  const message = error instanceof Error ? error.message : String(error);
  const lower = message.toLowerCase();

  if (
    lower.includes("context length") ||
    lower.includes("maximum context") ||
    lower.includes("too many tokens") ||
    lower.includes("token limit")
  ) {
    return new AIProcessingError(message, "token_limit");
  }

  if (
    lower.includes("rate limit") ||
    lower.includes("429") ||
    lower.includes("too many requests")
  ) {
    const retryMatch = message.match(/retry[- ]after[:\s]+(\d+)/i);
    const retryAfterMs = retryMatch ? Number(retryMatch[1]) * 1000 : 5000;
    return new AIProcessingError(message, "rate_limit", retryAfterMs);
  }

  if (
    lower.includes("quota") ||
    lower.includes("insufficient") ||
    lower.includes("billing") ||
    lower.includes("exceeded your current")
  ) {
    return new AIProcessingError(message, "quota");
  }

  if (
    lower.includes("invalid api key") ||
    lower.includes("authentication") ||
    lower.includes("401") ||
    lower.includes("incorrect api key")
  ) {
    return new AIProcessingError(message, "auth");
  }

  return new AIProcessingError(message, "other");
}

export function monitoringRunStatusForError(errorClass: AIErrorClass): "paused_quota" | "paused_auth" | "failed" {
  if (errorClass === "quota") return "paused_quota";
  if (errorClass === "auth") return "paused_auth";
  return "failed";
}
