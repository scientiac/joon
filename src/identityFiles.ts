import { Directory, File } from 'expo-file-system';

/** Save an identity (certificate + private key, PEM) to a folder the user picks. */
export async function exportToFile(name: string, pem: string): Promise<string | null> {
  let dir: Directory;
  try {
    dir = await Directory.pickDirectoryAsync();
  } catch {
    return null; // picker dismissed
  }
  const safe = name.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'identity';
  const file = dir.createFile(`${safe}.pem`, 'application/octet-stream');
  await file.write(pem);
  return file.name;
}

/**
 * Pick one file holding both blocks, or two files (certificate and key).
 * Returns null when the picker is dismissed.
 */
export async function importFromFiles(): Promise<{ cert: string; key: string } | null> {
  const picked = await File.pickFileAsync({ multipleFiles: true });
  if (picked.canceled) return null;
  const text = (await Promise.all(picked.result.map((f) => f.text()))).join('\n');
  return pemParts(text, 'Pick both files together.');
}

/**
 * The certificate and private key blocks in some PEM text (files, or pasted by hand:
 * both blocks in one place or apart). Throws a short, human reason when one is missing.
 */
export function pemParts(text: string, hint = ''): { cert: string; key: string } {
  const cert = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/.exec(text)?.[0];
  const key = /-----BEGIN (?:RSA )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA )?PRIVATE KEY-----/.exec(text)?.[0];
  if (!cert && !key) throw new Error('No certificate or key found.');
  if (!cert) throw new Error(`Found a key but no certificate. ${hint}`.trim());
  if (!key) throw new Error(`Found a certificate but no private key. ${hint}`.trim());
  return { cert, key };
}
