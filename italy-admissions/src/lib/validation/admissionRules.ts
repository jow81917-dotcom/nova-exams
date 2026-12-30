import type { ExtractionResult } from "@/lib/ai/extractionSchema";

export type ValidationIssue = {
  level: "error" | "warning";
  message: string;
};

export function validateExtraction(result: ExtractionResult): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (!result.source_url?.trim()) {
    issues.push({ level: "error", message: "source_url is required" });
  }

  if (!result.academic_year?.trim()) {
    issues.push({ level: "warning", message: "Academic year not identified in source" });
  }

  const hasOpening = Boolean(result.opening_date);
  const hasClosing = Boolean(result.closing_date);

  if (!hasOpening && !hasClosing) {
    issues.push({ level: "warning", message: "No opening or closing date extracted" });
  }

  if ((hasOpening || hasClosing) && !result.supporting_excerpt?.trim()) {
    issues.push({
      level: "error",
      message: "Dates require a supporting excerpt from the official source",
    });
  }

  if (result.ambiguities.length > 0) {
    issues.push({
      level: "warning",
      message: `Ambiguities flagged: ${result.ambiguities.join("; ")}`,
    });
  }

  if (result.extraction_status === "failed") {
    issues.push({ level: "error", message: "Extraction marked as failed by model" });
  }

  return issues;
}

export function hasBlockingValidationErrors(issues: ValidationIssue[]): boolean {
  return issues.some((i) => i.level === "error");
}

export function parseFlexibleDate(value: string | null): Date | null {
  if (!value?.trim()) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function computeApplicationStatus(
  opening: Date | null,
  closing: Date | null,
  now = new Date(),
): "unknown" | "upcoming" | "open" | "closed" {
  if (!opening && !closing) return "unknown";
  if (opening && now < opening) return "upcoming";
  if (closing && now > closing) return "closed";
  if (opening && now >= opening) return "open";
  if (closing && now <= closing) return "open";
  return "unknown";
}
