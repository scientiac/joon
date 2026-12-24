// Per-site colours, assigned the way Lagrange does it (app/src/gmdoc/palette.c,
// lib/core/src/gmutil.c), then rendered as Material 3 tonal palettes.
//
//  1. Seed: the "~user" (or "/users/name") part of the path if there is one,
//     otherwise the host — so people on shared hosts get their own colours.
//  2. Hash: Lagrange's CRC-32 variant (initial value 0, result not inverted).
//  3. Joon spreads a site seed over the full hue wheel and derives a companion hue
//     from a second mixed hash. This keeps colours stable per site while avoiding
//     Lagrange's curated twelve-hue mapping.
import { argbFromRgb, Hct, hexFromArgb, TonalPalette } from '@material/material-color-utilities';
import { parse } from './url';

/** Lagrange's theme seed for a URL. */
/**
 * Per-site palette seeds the user saved (Lagrange's "palette seed"), keyed by site
 * root. Set by the theme provider; read here so every colour path honours them.
 */
let seedOverrides: Record<string, string> = {};
export function setSeedOverrides(map: Record<string, string>) {
  seedOverrides = map;
}

/** Lagrange's urlRoot: up to the "~user/" (or "/users/name/") area, else the host. */
export function siteRoot(url: string): string {
  const p = parse(url);
  const user = /^\/~[^/?]+\/?/.exec(p.path) ?? /^\/users\/[^/?]+\/?/i.exec(p.path);
  return `${p.scheme}://${p.authority ?? ''}${user ? user[0].replace(/\/?$/, '/') : '/'}`;
}

/** The seed a site's colours come from: the user's saved seed, else Lagrange's default. */
export function themeSeed(url: string): string {
  return seedOverrides[siteRoot(url)] || defaultSeed(url);
}

/** Lagrange's urlThemeSeed: the "~user" part if there is one, else the host. */
export function defaultSeed(url: string): string {
  const p = parse(url);
  const user = /^\/~([^/?]+)/.exec(p.path) ?? /^\/users\/([^/?]+)/i.exec(p.path);
  if (user) return user[1];
  const auth = p.authority ?? '';
  return auth.slice(auth.lastIndexOf('@') + 1).replace(/:\d+$/, '');
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function utf8(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

/** Lagrange's themeHash_: CRC-32 table, but starting from 0 and not inverted. */
export function themeHash(seed: string): number {
  let crc = 0;
  for (const b of utf8(seed)) crc = (CRC_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8)) >>> 0;
  return crc >>> 0;
}

function mix32(value: number): number {
  let x = value >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}

/** Lagrange's HSL hue → the matching HCT hue Material's palettes use. */
function hctHue(hslHue: number): number {
  const h = (((hslHue % 360) + 360) % 360) / 60;
  const x = 1 - Math.abs((h % 2) - 1);
  const [r, g, b] =
    h < 1 ? [1, x, 0] : h < 2 ? [x, 1, 0] : h < 3 ? [0, 1, x] : h < 4 ? [0, x, 1] : h < 5 ? [x, 0, 1] : [1, 0, x];
  return Hct.fromInt(argbFromRgb(Math.round(r * 255), Math.round(g * 255), Math.round(b * 255))).hue;
}

export type SiteHues = { primary: number; alt: number; key: string };

/** Primary and companion hue for a URL, derived from its stable site seed. */
export function siteHues(url: string): SiteHues {
  return huesForSeed(themeSeed(url));
}

/** Primary and companion hue for a seed string (for previews while typing a seed). */
export function huesForSeed(seedText: string): SiteHues {
  const seed = themeHash(seedText);
  const primary = mix32(seed) % 360;
  let alt = mix32(seed ^ 0x9e3779b9) % 360;
  const separation = Math.abs(primary - alt);
  if (Math.min(separation, 360 - separation) < 72) alt = (alt + 144) % 360;
  const primaryHue = hctHue(primary);
  const altHue = hctHue(alt);
  return {
    primary: primaryHue,
    alt: altHue,
    key: `${Math.round(primaryHue)}:${Math.round(altHue)}`,
  };
}

export type SiteRoles = {
  bg: string;
  fg: string;
  muted: string;
  chrome: string;
  surface: string;
  border: string;
  outline: string;
  accent: string;
  onAccent: string;
  accentSoft: string;
  onAccentSoft: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  error: string;
};

const cache = new Map<string, SiteRoles>();

// Chroma per palette: vivid accents, surfaces clearly tinted, so each capsule
// reads as its own place. The companion hue colours the secondary roles, giving
// sites Lagrange's two-tone character.
const CHROMA = { primary: 68, secondary: 40, neutral: 14, neutralVariant: 22 };

export function siteRoles(hues: SiteHues, dark: boolean): SiteRoles {
  // Include the resolved hues as well as the seed choice. This prevents an older
  // cached palette from surviving when Joon's hue mapping changes during refresh.
  const key = `${hues.key}-${hues.primary.toFixed(2)}-${hues.alt.toFixed(2)}-${dark}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const P = TonalPalette.fromHueAndChroma(hues.primary, CHROMA.primary);
  const S = TonalPalette.fromHueAndChroma(hues.alt, CHROMA.secondary);
  const N = TonalPalette.fromHueAndChroma(hues.primary, CHROMA.neutral);
  const V = TonalPalette.fromHueAndChroma(hues.primary, CHROMA.neutralVariant);
  const c = (palette: TonalPalette, tone: number) => hexFromArgb(palette.tone(tone));
  // Same tone ladder as Material 3's light/dark schemes, on the tinted palettes.
  const roles: SiteRoles = dark
    ? {
        bg: c(N, 8),
        fg: c(N, 92),
        muted: c(V, 80),
        chrome: c(N, 16),
        surface: c(V, 24),
        border: c(V, 32),
        outline: c(V, 62),
        accent: c(P, 80),
        onAccent: c(P, 20),
        accentSoft: c(S, 30),
        onAccentSoft: c(S, 90),
        primaryContainer: c(P, 30),
        onPrimaryContainer: c(P, 90),
        error: '#F2B8B5',
      }
    : {
        bg: c(N, 97),
        fg: c(N, 10),
        muted: c(V, 30),
        chrome: c(N, 91),
        surface: c(V, 88),
        border: c(V, 80),
        outline: c(V, 50),
        accent: c(P, 40),
        onAccent: c(P, 100),
        accentSoft: c(S, 88),
        onAccentSoft: c(S, 10),
        primaryContainer: c(P, 90),
        onPrimaryContainer: c(P, 10),
        error: '#B3261E',
      };
  cache.set(key, roles);
  return roles;
}
