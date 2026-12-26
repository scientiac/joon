export type FeedFormat = 'gemini' | 'atom' | 'rss' | 'json';

export type FeedSource = {
  url: string;
  title: string;
  /** True after the user manually renames the source so refreshes keep their label. */
  customTitle?: boolean;
  format: FeedFormat;
  addedAt: number;
  lastFetched?: number;
  lastError?: string;
};

export type FeedEntry = {
  sourceUrl: string;
  sourceTitle: string;
  url: string;
  title: string;
  /** ISO calendar date (`YYYY-MM-DD`) used for reverse-chronological grouping. */
  date: string;
  /** Epoch milliseconds for ordering entries within the same calendar date. */
  timestamp: number;
};
