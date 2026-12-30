export type FetchResult = {
  success: boolean;
  httpStatus?: number;
  text?: string;
  contentHash?: string;
  storedPath?: string;
  errorMessage?: string;
  durationMs: number;
};

export interface ContentFetcher {
  fetch(url: string): Promise<FetchResult>;
}
