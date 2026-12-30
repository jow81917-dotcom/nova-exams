import {
  extractionResultSchema,
  parseExtractionResult,
  type ExtractionResult,
} from "@/lib/ai/extractionSchema";
import { EXTRACTION_SYSTEM_PROMPT, buildExtractionUserPrompt } from "@/lib/ai/prompts";
import { AIProcessingError, classifyAIError } from "@/lib/ai/errors";

export type ExtractFromContentParams = {
  sourceUrl: string;
  content: string;
  targetAcademicYear: string;
};

export interface AIExtractor {
  extract(params: ExtractFromContentParams): Promise<ExtractionResult>;
}

const CHUNK_CHAR_LIMIT = 12_000;

export function splitContentIntoChunks(content: string, maxChars = CHUNK_CHAR_LIMIT): string[] {
  if (content.length <= maxChars) return [content];
  const chunks: string[] = [];
  let i = 0;
  while (i < content.length) {
    chunks.push(content.slice(i, i + maxChars));
    i += maxChars;
  }
  return chunks;
}

export class OpenAIExtractor implements AIExtractor {
  constructor(
    private readonly apiKey: string,
    private readonly model = process.env.AI_MODEL ?? "gpt-4o-mini",
  ) {}

  async extract(params: ExtractFromContentParams): Promise<ExtractionResult> {
    const chunks = splitContentIntoChunks(params.content);
    if (chunks.length > 1) {
      throw new AIProcessingError(
        "Content requires chunked extraction; use processExtractionTask",
        "token_limit",
      );
    }
    return this.extractSingle(params.content, params.sourceUrl, params.targetAcademicYear);
  }

  async extractSingle(
    content: string,
    sourceUrl: string,
    targetAcademicYear: string,
  ): Promise<ExtractionResult> {
    try {
      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0,
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "admission_extraction",
              strict: true,
              schema: zodToJsonSchema(),
            },
          },
          messages: [
            { role: "system", content: EXTRACTION_SYSTEM_PROMPT },
            {
              role: "user",
              content: buildExtractionUserPrompt({ sourceUrl, content, targetAcademicYear }),
            },
          ],
        }),
      });

      if (!response.ok) {
        const body = await response.text();
        throw classifyAIError(new Error(`${response.status}: ${body}`));
      }

      const json = (await response.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      const rawContent = json.choices?.[0]?.message?.content;
      if (!rawContent) {
        throw new AIProcessingError("Empty AI response", "other");
      }

      const parsed = JSON.parse(rawContent) as unknown;
      const result = parseExtractionResult(parsed);
      if (!result.success) {
        throw new AIProcessingError(`Invalid extraction: ${result.errors.join(", ")}`, "other");
      }
      return result.data;
    } catch (e) {
      throw classifyAIError(e);
    }
  }
}

function zodToJsonSchema(): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: [
      "university_name",
      "program_name",
      "degree_level",
      "academic_year",
      "application_round",
      "opening_date",
      "closing_date",
      "application_portal_url",
      "announcement_title",
      "source_url",
      "supporting_excerpt",
      "requirements",
      "language_requirements",
      "entrance_test_requirements",
      "scholarship_information",
      "ambiguities",
      "extraction_status",
    ],
    properties: {
      university_name: { type: ["string", "null"] },
      program_name: { type: ["string", "null"] },
      degree_level: { type: ["string", "null"] },
      academic_year: { type: ["string", "null"] },
      application_round: { type: ["string", "null"] },
      opening_date: { type: ["string", "null"] },
      closing_date: { type: ["string", "null"] },
      application_portal_url: { type: ["string", "null"] },
      announcement_title: { type: ["string", "null"] },
      source_url: { type: "string" },
      supporting_excerpt: { type: ["string", "null"] },
      requirements: { type: "array", items: { type: "string" } },
      language_requirements: { type: "array", items: { type: "string" } },
      entrance_test_requirements: { type: "array", items: { type: "string" } },
      scholarship_information: { type: "array", items: { type: "string" } },
      ambiguities: { type: "array", items: { type: "string" } },
      extraction_status: { type: "string", enum: ["complete", "needs_review", "failed"] },
    },
  };
}

export function getDefaultExtractor(): AIExtractor | null {
  const key = process.env.AI_API_KEY;
  if (!key) return null;
  return new OpenAIExtractor(key);
}

// Keep schema import referenced for tooling
void extractionResultSchema;
