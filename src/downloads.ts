// Downloads go to a folder you choose once. Android's folder picker is a system
// screen Joon can't restyle, so it only appears the first time (or from Settings →
// Downloads); the folder's access is kept across launches.
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Directory, File } from 'expo-file-system';
import { Platform } from 'react-native';

const KEY = 'joon.download-dir.v1';
const nativeFiles = () => require('expo-file-system') as typeof import('expo-file-system');

async function folder(choose: boolean): Promise<{ dir: Directory; remembered: boolean }> {
  const { Directory } = nativeFiles();
  if (!choose) {
    const uri = await AsyncStorage.getItem(KEY);
    if (uri) {
      try {
        const dir = new Directory(uri);
        if (dir.exists) return { dir, remembered: true };
      } catch {
        // gone or no longer allowed: ask again
      }
    }
  }
  const dir = await Directory.pickDirectoryAsync();
  await AsyncStorage.setItem(KEY, dir.uri);
  return { dir, remembered: false };
}

const MIME_RE = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i;

const safeFileName = (name: string) =>
  name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || 'download';

const safeMimeType = (mime: string) => {
  const clean = mime.split(';')[0].trim().toLowerCase();
  return MIME_RE.test(clean) ? clean : 'application/octet-stream';
};

const write = async (dir: Directory, name: string, base64: string, mime: string) => {
  const file = dir.createFile(safeFileName(name), safeMimeType(mime));
  await file.write(base64, { encoding: 'base64' });
  return file;
};

/**
 * Save bytes to the downloads folder (asking for one with `choose`, or the first time).
 * Throws on failure; a dismissed picker throws an error mentioning "cancel".
 */
export async function saveDownload(
  name: string,
  base64: string,
  mime: string,
  choose = false,
): Promise<{ file: Pick<File, 'name'>; folder: string }> {
  if (Platform.OS === 'web') {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const blob = new Blob([bytes], { type: safeMimeType(mime) });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = safeFileName(name);
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { file: { name: safeFileName(name) }, folder: 'Browser downloads' };
  }
  const { dir, remembered } = await folder(choose);
  try {
    return { file: await write(dir, name, base64, mime), folder: dir.name };
  } catch (e) {
    if (!remembered) throw e;
    // The remembered folder stopped working (moved, access revoked): pick another.
    const fresh = await folder(true);
    return { file: await write(fresh.dir, name, base64, mime), folder: fresh.dir.name };
  }
}

/** The remembered folder's name, or null when none is chosen yet. */
export async function downloadFolderName(): Promise<string | null> {
  if (Platform.OS === 'web') return 'Browser downloads';
  const uri = await AsyncStorage.getItem(KEY);
  if (!uri) return null;
  try {
    const { Directory } = nativeFiles();
    const dir = new Directory(uri);
    return dir.exists ? dir.name : null;
  } catch {
    return null;
  }
}

/** Pick a new downloads folder (Settings). Returns its name, or null if dismissed. */
export async function chooseDownloadFolder(): Promise<string | null> {
  if (Platform.OS === 'web') return 'Browser downloads';
  try {
    return (await folder(true)).dir.name;
  } catch {
    return null;
  }
}
