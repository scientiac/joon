import Constants from 'expo-constants';
import type { Bookmark } from './bookmarks';
import type { Line } from './gemtext';
import type { Visit } from './history';
import type { UpdateInfo } from './updates';
import { ABOUT_CHECK_URL, BOOKMARKS_URL, displayUrl, HISTORY_CLEAR_URL, HISTORY_URL } from './url';

const REPO_URL = 'https://github.com/scientiac/joon';
const ISSUES_URL = `${REPO_URL}/issues`;
const LICENSE_URL = `${REPO_URL}/blob/master/LICENSE`;
const NOTICES_URL = `${REPO_URL}/blob/master/NOTICE.md`;
const PRIVACY_URL = `${REPO_URL}/blob/master/PRIVACY.md`;
const AUTHOR_URL = 'https://github.com/scientiac';
const TWEMOJI_LICENSE_URL = 'https://creativecommons.org/licenses/by/4.0/';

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

/** Render `joon://about`: version, optional update link, links, author, license and required credits. */
export function renderAboutLines(update?: UpdateInfo | null): Line[] {
  const version = Constants.expoConfig?.version;
  const versionCode = Constants.expoConfig?.android?.versionCode;
  const versionLine = version ? `Version ${version}${versionCode ? ` (${versionCode})` : ''}` : null;

  const lines: Line[] = [{ kind: 'heading', level: 1, text: 'Joon' }];
  if (versionLine) lines.push({ kind: 'text', text: versionLine });
  lines.push(
    { kind: 'text', text: 'A quiet browser for Gemini and the smolweb.' },
    { kind: 'heading', level: 2, text: 'Links' },
    ...(update
      ? [{ kind: 'link' as const, url: update.url, href: update.url, label: `Download update (${update.version})` }]
      : []),
    { kind: 'link', url: ABOUT_CHECK_URL, href: ABOUT_CHECK_URL, label: 'Check for updates' },
    { kind: 'link', url: REPO_URL, href: REPO_URL, label: 'Source code' },
    { kind: 'link', url: ISSUES_URL, href: ISSUES_URL, label: 'Contribute and report issues' },
    { kind: 'link', url: PRIVACY_URL, href: PRIVACY_URL, label: 'Privacy policy' },
    { kind: 'heading', level: 2, text: 'Author' },
    { kind: 'link', url: AUTHOR_URL, href: AUTHOR_URL, label: 'scientiac' },
    { kind: 'heading', level: 2, text: 'License and credits' },
    { kind: 'link', url: LICENSE_URL, href: LICENSE_URL, label: 'MIT License' },
    { kind: 'link', url: NOTICES_URL, href: NOTICES_URL, label: 'Third-party notices' },
    // Attribution required by the Twemoji licence (CC BY 4.0). Full notices: NOTICE.md.
    {
      kind: 'link',
      url: TWEMOJI_LICENSE_URL,
      href: TWEMOJI_LICENSE_URL,
      label: 'Moon icon adapted from Twemoji by Twitter, Inc and other contributors, CC BY 4.0',
    },
  );

  return lines;
}
