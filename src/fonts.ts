import { JetBrainsMono_400Regular } from '@expo-google-fonts/jetbrains-mono/400Regular';
import { JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono/700Bold';
import { NotoEmoji_400Regular } from '@expo-google-fonts/noto-emoji/400Regular';

// JetBrains Mono: even glyph widths plus full box-drawing and block-element
// coverage, so ASCII/ANSI art lines up instead of drifting like the system mono.
export const MONO = 'JetBrainsMono';
export const MONO_BOLD = 'JetBrainsMono-Bold'; // custom fonts don't synthesise bold on Android
// Noto Emoji: Google's monochrome outline emoji font (inherits text colour).
export const EMOJI = 'NotoEmoji';
// Caveat: a handwritten face for the welcome page's proxy note.
export const HAND = 'Caveat';

export const fontAssets = {
  [MONO]: JetBrainsMono_400Regular,
  [MONO_BOLD]: JetBrainsMono_700Bold,
  [EMOJI]: NotoEmoji_400Regular,
  [HAND]: require('../assets/fonts/Caveat-Regular.ttf'),
};
