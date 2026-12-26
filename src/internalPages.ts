import type { Bookmark } from './bookmarks';
import type { Line } from './gemtext';
import type { Visit } from './history';
import { BOOKMARKS_URL, displayUrl, HISTORY_CLEAR_URL, HISTORY_URL } from './url';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatDay(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function formatTime(at: number): string {
  const d = new Date(at);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** Render `joon://history`: visited capsules grouped by day, newest first. */
export function renderHistoryLines(visits: Visit[]): Line[] {
  const lines: Line[] = [
    { kind: 'heading', level: 1, text: 'History' },
    { kind: 'link', url: BOOKMARKS_URL, href: BOOKMARKS_URL, label: 'Bookmarks' },
  ];

  if (visits.length === 0) {
    lines.push({ kind: 'text', text: 'No history yet.' });
    return lines;
  }

  lines.push({ kind: 'link', url: HISTORY_CLEAR_URL, href: HISTORY_CLEAR_URL, label: 'Clear history' });

  let lastDay: string | null = null;
  for (const visit of visits) {
    const day = formatDay(visit.at);
    if (day !== lastDay) {
      lines.push({ kind: 'heading', level: 2, text: day });
      lastDay = day;
    }
    const label = visit.title || displayUrl(visit.url).host || visit.url;
    lines.push({ kind: 'link', url: visit.url, href: visit.url, label, meta: formatTime(visit.at) });
  }

  return lines;
}

/** Render `joon://bookmarks`: saved capsules, newest first. */
export function renderBookmarksLines(bookmarks: Bookmark[]): Line[] {
  const lines: Line[] = [
    { kind: 'heading', level: 1, text: 'Bookmarks' },
    { kind: 'link', url: HISTORY_URL, href: HISTORY_URL, label: 'History' },
  ];

  if (bookmarks.length === 0) {
    lines.push({ kind: 'text', text: 'No bookmarks yet.' });
    return lines;
  }

  for (const mark of bookmarks) {
    const label = mark.title || displayUrl(mark.url).host || mark.url;
    lines.push({ kind: 'link', url: mark.url, href: mark.url, label });
  }

  return lines;
}
