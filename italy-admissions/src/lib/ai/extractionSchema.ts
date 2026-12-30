import { z } from "zod";

export const extractionResultSchema = z.object({
  university_name: z.string().nullable(),
  program_name: z.string().nullable(),
  degree_level: z.string().nullable(),
  academic_year: z.string().nullable(),
  application_round: z.string().nullable(),
  opening_date: z.string().nullable(),
  closing_date: z.string().nullable(),
  application_portal_url: z.string().nullable(),
  announcement_title: z.string().nullable(),
  source_url: z.string(),
  supporting_excerpt: z.string().nullable(),
  requirements: z.array(z.string()).default([]),
  language_requirements: z.array(z.string()).default([]),
  entrance_test_requirements: z.array(z.string()).default([]),
  scholarship_information: z.array(z.string()).default([]),
  ambiguities: z.array(z.string()).default([]),
  extraction_status: z.enum(["complete", "needs_review", "failed"]),
});

export type ExtractionResult = z.infer<typeof extractionResultSchema>;

export function parseExtractionResult(raw: unknown): {
  success: true;
  data: ExtractionResult;
} | {
  success: false;
  errors: string[];
} {
  const parsed = extractionResultSchema.safeParse(raw);
  if (parsed.success) {
    return { success: true, data: parsed.data };
  }
  return {
    success: false,
    errors: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
  };
}
