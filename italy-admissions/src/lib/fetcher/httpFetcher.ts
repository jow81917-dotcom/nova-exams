import { createHash } from "crypto";
import type { ContentFetcher, FetchResult } from "@/lib/fetcher/types";

const DEFAULT_TIMEOUT_MS = 30_000;

export class HttpContentFetcher implements ContentFetcher {
  constructor(private readonly timeoutMs = DEFAULT_TIMEOUT_MS) {}

  async fetch(url: string): Promise<FetchResult> {
    const start = Date.now();
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          "User-Agent": "NovaItalyAdmissionsTracker/1.0 (+monitoring)",
          Accept: "text/html,application/pdf,*/*",
        },
        redirect: "follow",
      });

      clearTimeout(timer);

      const buffer = await response.arrayBuffer();
      const text = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
      const contentHash = createHash("sha256").update(buffer).digest("hex");

      if (!response.ok) {
        return {
          success: false,
          httpStatus: response.status,
          errorMessage: `HTTP ${response.status}`,
          durationMs: Date.now() - start,
        };
      }

      return {
        success: true,
        httpStatus: response.status,
        text,
        contentHash,
        durationMs: Date.now() - start,
      };
    } catch (err) {
      return {
        success: false,
        errorMessage: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - start,
      };
    }
  }
}

export function getDefaultFetcher(): ContentFetcher {
  return new HttpContentFetcher();
}
