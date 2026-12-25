import type { Line } from '../gemtext';
import { displayUrl } from '../url';
import { getFeedEntries, getFeedSources } from './store';
import type { FeedEntry } from './types';
import { FEED_ADD_URL, FEED_MANAGE_URL, FEED_URL, feedRemoveUrl, isFeedManageUrl } from './url';

/**
 * Render `joon://feed` (pure chronological gemfeed matching gemini://nytpu.com/feed.gmi)
 * or `joon://feed/manage` (quiet source list with remove links and per-source errors).
 */
export function renderFeedLines(url: string): Line[] {
  if (isFeedManageUrl(url)) return renderManageLines();
  return renderTimelineLines();
}

function compareEntries(a: FeedEntry, b: FeedEntry): number {
  // Undated entries sink to the bottom; dated entries sort newest calendar day first,
  // then newest timestamp within the same day.
  if (a.date !== b.date) {
    if (!a.date) return 1;
    if (!b.date) return -1;
    return b.date.localeCompare(a.date);
  }
  return b.timestamp - a.timestamp;
}

function renderTimelineLines(): Line[] {
  const sources = getFeedSources();
  const lines: Line[] = [{ kind: 'heading', level: 1, text: 'Joonkiri' }];

  if (sources.length === 0) {
    lines.push({ kind: 'link', url: FEED_ADD_URL, href: FEED_ADD_URL, label: 'Add feed URL', input: true });
    lines.push({ kind: 'text', text: 'No feeds yet.' });
    return lines;
  }

  lines.push({ kind: 'link', url: FEED_MANAGE_URL, href: FEED_MANAGE_URL, label: 'Manage sources' });

  const entries = getFeedEntries().slice().sort(compareEntries);
  if (entries.length === 0) {
    lines.push({ kind: 'text', text: 'No entries yet.' });
  } else {
    let lastDate: string | null = null;
    for (const entry of entries) {
      const heading = entry.date || 'Undated';
      if (heading !== lastDate) {
        lines.push({ kind: 'heading', level: 2, text: heading });
        lastDate = heading;
      }
      const label = `${entry.sourceTitle} - ${entry.title}`;
      lines.push({ kind: 'link', url: entry.url, href: entry.url, label });
    }
  }

  return lines;
}

function renderManageLines(): Line[] {
  const sources = getFeedSources();
  const lines: Line[] = [{ kind: 'heading', level: 1, text: 'Joonkiri sources' }];

  if (sources.length === 0) {
    lines.push({ kind: 'text', text: 'No feeds yet.' });
  } else {
    lines.push({ kind: 'heading', level: 2, text: 'Sources' });
    for (const src of sources) {
      const { host, path } = displayUrl(src.url);
      const where = `${host}${path}`;
      const href = feedRemoveUrl(src.url);
      lines.push({
        kind: 'link',
        url: href,
        href,
        label: `Remove · ${src.title}`,
        meta: `${src.format} · ${where}`,
      });
      if (src.lastError) {
        lines.push({ kind: 'quote', text: src.lastError });
      }
    }
  }

  lines.push({ kind: 'link', url: FEED_ADD_URL, href: FEED_ADD_URL, label: 'Add feed URL', input: true });
  lines.push({ kind: 'link', url: FEED_URL, href: FEED_URL, label: 'Back to Joonkiri' });
  return lines;
}
