import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  computeApplicationStatus,
  parseFlexibleDate,
} from "@/lib/validation/admissionRules";

type ProposedValues = {
  academic_year?: string;
  application_round?: string;
  opening_date?: string | null;
  closing_date?: string | null;
  application_portal_url?: string | null;
  announcement_title?: string | null;
  announcement_url?: string | null;
  supporting_excerpt?: string | null;
  eligibility_notes?: string | null;
};

export async function applyReviewApproval(params: {
  reviewItemId: string;
  staffUserId: string;
  correctedValues?: ProposedValues;
  reviewStatus: "approved" | "corrected";
  reviewerNotes?: string;
}) {
  const item = await prisma.reviewItem.findUniqueOrThrow({
    where: { id: params.reviewItemId },
    include: { admissionCall: true },
  });

  const proposed = {
    ...(item.proposedValues as ProposedValues),
    ...params.correctedValues,
  };

  if (!item.universityId || !item.programId) {
    throw new Error("Review item must be linked to university and program");
  }

  const academicYear = proposed.academic_year ?? "2027-2028";
  const applicationRound = proposed.application_round ?? "Main";
  const opening = parseFlexibleDate(proposed.opening_date ?? null);
  const closing = parseFlexibleDate(proposed.closing_date ?? null);

  const existing =
    item.admissionCall ??
    (await prisma.admissionCall.findUnique({
      where: {
        programId_academicYear_applicationRound: {
          programId: item.programId,
          academicYear,
          applicationRound,
        },
      },
    }));

  const previousSnapshot = existing
    ? {
        opening_date: existing.openingDate?.toISOString() ?? null,
        closing_date: existing.closingDate?.toISOString() ?? null,
        application_status: existing.applicationStatus,
        verification_status: existing.verificationStatus,
      }
    : null;

  const applicationStatus = computeApplicationStatus(opening, closing);

  const data: Prisma.AdmissionCallUncheckedCreateInput = {
    universityId: item.universityId,
    programId: item.programId,
    academicYear,
    applicationRound,
    openingDate: opening,
    closingDate: closing,
    openingDateDisplayRaw: proposed.opening_date ?? null,
    closingDateDisplayRaw: proposed.closing_date ?? null,
    applicationPortalUrl: proposed.application_portal_url ?? null,
    announcementTitle: proposed.announcement_title ?? null,
    announcementUrl: proposed.announcement_url ?? item.sourceUrl ?? null,
    supportingExcerpt: proposed.supporting_excerpt ?? item.supportingExcerpt ?? null,
    eligibilityNotes: proposed.eligibility_notes ?? null,
    sourceId: item.sourceId,
    dateLastVerified: new Date(),
    applicationStatus,
    verificationStatus: "verified",
  };

  const admissionCall = existing
    ? await prisma.admissionCall.update({
        where: { id: existing.id },
        data,
      })
    : await prisma.admissionCall.create({ data });

  await prisma.admissionCallHistory.create({
    data: {
      admissionCallId: admissionCall.id,
      changedById: params.staffUserId,
      sourceId: item.sourceId,
      supportingExcerpt: data.supportingExcerpt ?? undefined,
      reviewItemId: item.id,
      snapshot: {
        previous: previousSnapshot,
        applied: proposed,
        review_status: params.reviewStatus,
      },
    },
  });

  await prisma.reviewItem.update({
    where: { id: item.id },
    data: {
      reviewStatus: params.reviewStatus,
      reviewedById: params.staffUserId,
      reviewedAt: new Date(),
      reviewerNotes: params.reviewerNotes,
      admissionCallId: admissionCall.id,
      previousValues: previousSnapshot ?? undefined,
    },
  });

  return admissionCall;
}

export async function rejectReviewItem(params: {
  reviewItemId: string;
  staffUserId: string;
  reviewerNotes?: string;
}) {
  return prisma.reviewItem.update({
    where: { id: params.reviewItemId },
    data: {
      reviewStatus: "rejected",
      reviewedById: params.staffUserId,
      reviewedAt: new Date(),
      reviewerNotes: params.reviewerNotes,
    },
  });
}
