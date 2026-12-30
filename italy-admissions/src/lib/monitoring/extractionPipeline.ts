import { prisma } from "@/lib/db";
import { getDefaultExtractor, OpenAIExtractor, splitContentIntoChunks } from "@/lib/ai/extractor";
import { classifyAIError } from "@/lib/ai/errors";
import { validateExtraction, hasBlockingValidationErrors } from "@/lib/validation/admissionRules";
import type { ExtractionResult } from "@/lib/ai/extractionSchema";
import { readStoredContent } from "@/lib/monitoring/contentStore";

const MAX_RATE_RETRIES = 5;

export async function createReviewItemFromExtraction(params: {
  sourceId: string;
  universityId?: string | null;
  programId?: string | null;
  sourceUrl: string;
  result: ExtractionResult;
}) {
  const validationIssues = validateExtraction(params.result);
  const proposedValues = {
    academic_year: params.result.academic_year,
    application_round: params.result.application_round,
    opening_date: params.result.opening_date,
    closing_date: params.result.closing_date,
    application_portal_url: params.result.application_portal_url,
    announcement_title: params.result.announcement_title,
    supporting_excerpt: params.result.supporting_excerpt,
  };

  const dedupeKey = [
    params.sourceId,
    params.programId ?? "none",
    params.result.academic_year ?? "unknown",
    params.result.application_round ?? "Main",
    "admission_dates",
  ].join(":");

  const existingPending = await prisma.reviewItem.findFirst({
    where: { dedupeKey, reviewStatus: "pending" },
  });
  if (existingPending) {
    return existingPending;
  }

  return prisma.reviewItem.create({
    data: {
      sourceId: params.sourceId,
      universityId: params.universityId ?? undefined,
      programId: params.programId ?? undefined,
      proposedValues,
      supportingExcerpt: params.result.supporting_excerpt,
      sourceUrl: params.sourceUrl,
      announcementTitle: params.result.announcement_title,
      academicYearRaw: params.result.academic_year,
      confidenceIndicator: params.result.extraction_status,
      validationErrors: validationIssues,
      dedupeKey,
      reviewStatus: "pending",
    },
  });
}

export async function processExtractionTask(taskId: string): Promise<void> {
  const task = await prisma.extractionTask.findUniqueOrThrow({
    where: { id: taskId },
    include: {
      chunks: { orderBy: { chunkIndex: "asc" } },
      sourceCheck: { include: { source: true } },
    },
  });

  const extractor = getDefaultExtractor();
  if (!extractor) {
    await prisma.extractionTask.update({
      where: { id: taskId },
      data: { status: "failed", errorClass: "auth" },
    });
    throw new Error("AI_API_KEY not configured");
  }

  const openAi = extractor as OpenAIExtractor;
  const source = task.sourceCheck.source;
  const targetYear = process.env.TARGET_ACADEMIC_YEAR ?? "2027-2028";

  let content = "";
  if (task.sourceCheck.fetchedContentLocation) {
    content = await readStoredContent(task.sourceCheck.fetchedContentLocation);
  }

  const chunks =
    task.chunks.length > 0
      ? task.chunks
      : await createChunksForTask(taskId, content);

  await prisma.extractionTask.update({
    where: { id: taskId },
    data: { status: "processing" },
  });

  const partialResults: ExtractionResult[] = [];

  for (const chunk of chunks) {
    if (chunk.status === "completed" && chunk.resultJson) {
      partialResults.push(chunk.resultJson as ExtractionResult);
      continue;
    }

    let chunkText = content;
    if (chunks.length > 1) {
      const parts = splitContentIntoChunks(content);
      chunkText = parts[chunk.chunkIndex] ?? "";
    }

    try {
      const result = await openAi.extractSingle(chunkText, source.sourceUrl, targetYear);
      partialResults.push(result);
      await prisma.extractionChunk.update({
        where: { id: chunk.id },
        data: { status: "completed", resultJson: result },
      });
      await prisma.extractionTask.update({
        where: { id: taskId },
        data: { partialResult: partialResults },
      });
    } catch (err) {
      const classified = classifyAIError(err);

      if (classified.errorClass === "token_limit" && chunks.length === 1) {
        await recreateSmallerChunks(taskId, content);
        await prisma.extractionTask.update({
          where: { id: taskId },
          data: { status: "queued", errorClass: "token_limit", retryCount: { increment: 1 } },
        });
        return;
      }

      if (classified.errorClass === "rate_limit" && task.retryCount < MAX_RATE_RETRIES) {
        const delay = classified.retryAfterMs ?? 5000 * 2 ** task.retryCount;
        await prisma.extractionTask.update({
          where: { id: taskId },
          data: {
            status: "paused",
            errorClass: "rate_limit",
            retryCount: { increment: 1 },
            nextRetryAt: new Date(Date.now() + delay),
          },
        });
        throw classified;
      }

      await prisma.extractionTask.update({
        where: { id: taskId },
        data: {
          status: "failed",
          errorClass: classified.errorClass,
        },
      });
      throw classified;
    }
  }

  const merged = mergeExtractionResults(partialResults, source.sourceUrl);

  await prisma.extractionTask.update({
    where: { id: taskId },
    data: { status: "completed", partialResult: merged },
  });

  await createReviewItemFromExtraction({
    sourceId: source.id,
    universityId: source.universityId,
    programId: source.programId,
    sourceUrl: source.sourceUrl,
    result: merged,
  });

  const issues = validateExtraction(merged);
  if (hasBlockingValidationErrors(issues)) {
    await prisma.notification.create({
      data: {
        type: "validation_errors",
        payload: { sourceId: source.id, taskId, issues },
      },
    });
  }
}

async function createChunksForTask(taskId: string, content: string) {
  const parts = splitContentIntoChunks(content);
  const created = await Promise.all(
    parts.map((part, index) =>
      prisma.extractionChunk.create({
        data: {
          extractionTaskId: taskId,
          chunkIndex: index,
          contentRef: part.slice(0, 64),
          status: "pending",
        },
      }),
    ),
  );
  return created;
}

async function recreateSmallerChunks(taskId: string, content: string) {
  await prisma.extractionChunk.deleteMany({ where: { extractionTaskId: taskId } });
  const smaller = splitContentIntoChunks(content, 6000);
  await Promise.all(
    smaller.map((part, index) =>
      prisma.extractionChunk.create({
        data: {
          extractionTaskId: taskId,
          chunkIndex: index,
          contentRef: part.slice(0, 64),
          status: "pending",
        },
      }),
    ),
  );
}

function mergeExtractionResults(results: ExtractionResult[], sourceUrl: string): ExtractionResult {
  const base = results[0];
  if (!base) {
    return {
      university_name: null,
      program_name: null,
      degree_level: null,
      academic_year: null,
      application_round: null,
      opening_date: null,
      closing_date: null,
      application_portal_url: null,
      announcement_title: null,
      source_url: sourceUrl,
      supporting_excerpt: null,
      requirements: [],
      language_requirements: [],
      entrance_test_requirements: [],
      scholarship_information: [],
      ambiguities: [],
      extraction_status: "failed",
    };
  }

  for (const r of results.slice(1)) {
    if (!base.opening_date && r.opening_date) base.opening_date = r.opening_date;
    if (!base.closing_date && r.closing_date) base.closing_date = r.closing_date;
    base.ambiguities = [...base.ambiguities, ...r.ambiguities];
    base.requirements = [...new Set([...base.requirements, ...r.requirements])];
  }

  if (base.extraction_status === "complete" && base.ambiguities.length > 0) {
    base.extraction_status = "needs_review";
  }

  return base;
}
