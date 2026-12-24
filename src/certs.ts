// Self-signed client certificates for Gemini identities, built with node-forge.
// Pure JS (no Expo imports) so it can be unit-tested in Node.
import forge from 'node-forge';

const MISFIN_USER_ID_OID = '0.9.2342.19200300.100.1.1';

export type BuiltCert = {
  cert: string;
  key: string;
  fingerprint: string;
  name: string;
  expires: number;
  misfinAddress?: string;
};

/** Build a self-signed certificate around an RSA private key (PKCS#8 or PKCS#1 PEM). */
export function buildCert(
  keyPem: string,
  name: string,
  years: number,
  randomHex: (bytes: number) => string,
  misfinAddress?: string,
): BuiltCert {
  const priv = forge.pki.privateKeyFromPem(keyPem) as forge.pki.rsa.PrivateKey;
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.setRsaPublicKey(priv.n, priv.e);
  cert.serialNumber = '01' + randomHex(15); // positive, 16 bytes
  const now = Date.now();
  cert.validity.notBefore = new Date(now - 60_000);
  const notAfter = new Date(now);
  notAfter.setFullYear(notAfter.getFullYear() + years);
  cert.validity.notAfter = notAfter;
  const mailbox = misfinAddress?.trim() ?? '';
  const at = mailbox.lastIndexOf('@');
  if (mailbox && (at <= 0 || at === mailbox.length - 1 || /[\s\r\n]/.test(mailbox))) throw new Error('Misfin address must be mailbox@host.');
  const subject = [
    { name: 'commonName', value: name },
    ...(mailbox
      ? [{ type: MISFIN_USER_ID_OID, name: 'userId', shortName: 'UID', value: mailbox.slice(0, at) }]
      : []),
  ];
  cert.setSubject(subject);
  cert.setIssuer(subject);
  if (mailbox) cert.setExtensions([{ name: 'subjectAltName', altNames: [{ type: 2, value: mailbox.slice(at + 1) }] }]);
  cert.sign(priv, forge.md.sha256.create());
  const pem = forge.pki.certificateToPem(cert);
  return { cert: pem, key: toPkcs8(priv), fingerprint: fingerprint(pem), name, expires: notAfter.getTime(), misfinAddress: mailbox || undefined };
}

/** Validate an imported certificate + key pair; normalises the key to PKCS#8. */
export function importCert(certPem: string, keyPem: string): BuiltCert {
  let cert: forge.pki.Certificate;
  let priv: forge.pki.rsa.PrivateKey;
  try {
    cert = forge.pki.certificateFromPem(certPem);
  } catch {
    throw new Error("That certificate couldn't be read. Paste a PEM block starting with -----BEGIN CERTIFICATE-----.");
  }
  try {
    priv = forge.pki.privateKeyFromPem(keyPem) as forge.pki.rsa.PrivateKey;
  } catch {
    throw new Error("That key couldn't be read. Only RSA keys in PEM format are supported for now.");
  }
  const pub = cert.publicKey as forge.pki.rsa.PublicKey;
  if (!pub.n || pub.n.compareTo(priv.n) !== 0) throw new Error("The key doesn't belong to this certificate.");
  const cn = cert.subject.getField('CN')?.value as string | undefined;
  const uid = cert.subject.attributes.find((attribute) => attribute.type === MISFIN_USER_ID_OID)?.value as string | undefined;
  const altNames = (cert.getExtension('subjectAltName') as any)?.altNames as
    | { type: number; value?: string }[]
    | undefined;
  const domain = altNames?.find((alt) => alt.type === 2)?.value;
  return {
    cert: forge.pki.certificateToPem(cert),
    key: toPkcs8(priv),
    fingerprint: fingerprint(certPem),
    name: cn || 'Imported identity',
    expires: cert.validity.notAfter.getTime(),
    misfinAddress: uid && domain ? `${uid}@${domain}` : undefined,
  };
}

/** Read the Misfin USER_ID and DNS identity from an existing client certificate. */
export function misfinAddressFromCert(certPem: string): string | undefined {
  try {
    const cert = forge.pki.certificateFromPem(certPem);
    const uid = cert.subject.attributes.find((attribute) => attribute.type === MISFIN_USER_ID_OID)?.value as string | undefined;
    const altNames = (cert.getExtension('subjectAltName') as any)?.altNames as
      | { type: number; value?: string }[]
      | undefined;
    const domain = altNames?.find((alt) => alt.type === 2)?.value;
    return uid && domain ? `${uid}@${domain}` : undefined;
  } catch {
    return undefined;
  }
}

/** SHA-256 over the certificate's DER encoding, as colon-separated hex. */
export function fingerprint(certPem: string): string {
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(forge.pki.certificateFromPem(certPem))).getBytes();
  const hex = forge.md.sha256.create().update(der).digest().toHex().toUpperCase();
  return hex.match(/../g)!.join(':');
}

function toPkcs8(priv: forge.pki.rsa.PrivateKey): string {
  return forge.pki.privateKeyInfoToPem(forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(priv)));
}
