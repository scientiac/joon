import Ionicons from '@expo/vector-icons/Ionicons';
import { useAudioPlayer, useAudioPlayerStatus, type AudioPlayer } from 'expo-audio';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { cacheFile, type MediaKind } from '../media';
import { LinearProgress } from './m3';
import { useBarOverride, type Theme } from '../theme';
import { displayUrl, fileName } from '../url';

export type MediaState =
  | { state: 'loading'; bytes?: number } // bytes received so far (native transport)
  | { state: 'image'; uri: string }
  | { state: 'audio'; base64: string; mime: string }
  | { state: 'error'; message: string };

/**
 * An image or audio link, shown as a card instead of a bare link. Tap the card to
 * preview the image or start the audio right there; tap again to put it away.
 */
export function MediaCard({
  t,
  kind,
  href,
  label,
  media,
  onToggle,
  onMenu,
  onView,
}: {
  t: Theme;
  kind: MediaKind;
  href: string;
  label: string;
  media?: MediaState;
  onToggle: () => void;
  onMenu: (at: { x: number; y: number }) => void;
  onView: (uri: string) => void;
}) {
  const open = media && media.state !== 'error';
  const name = fileName(href);
  const subtitle = label === href || label === name ? displayUrl(href).host : name;

  return (
    <View style={[styles.card, { backgroundColor: t.surface }]}>
      <Pressable
        onPress={onToggle}
        onLongPress={(e) => onMenu({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY })}
        android_ripple={{ color: t.ripple }}
        accessibilityRole="button"
        accessibilityLabel={`${kind === 'image' ? 'Image' : 'Audio'}: ${label}`}
        accessibilityState={{ expanded: !!open }}
        style={styles.header}
      >
        <View style={[styles.tile, { backgroundColor: t.accentSoft }]}>
          <Ionicons
            name={kind === 'image' ? 'image-outline' : 'musical-notes-outline'}
            size={20}
            color={t.onAccentSoft}
          />
        </View>
        <View style={styles.flex}>
          <Text numberOfLines={2} style={[styles.title, { color: t.fg }]}>
            {label}
          </Text>
          <Text numberOfLines={1} style={[styles.subtitle, { color: t.muted }]}>
            {media?.state === 'loading' ? `Loading${media.bytes ? ` · ${formatSize(media.bytes)}` : '…'}` : subtitle}
          </Text>
        </View>
        {media?.state === 'loading' ? (
          <View style={styles.round} /> // the progress bar below says it's loading
        ) : kind === 'audio' && !open ? (
          <View style={[styles.round, { backgroundColor: t.accent }]}>
            <Ionicons name="play" size={18} color={t.onAccent} style={styles.playNudge} />
          </View>
        ) : (
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={20} color={t.muted} />
        )}
      </Pressable>
      {media?.state === 'loading' && <LinearProgress t={t} style={styles.progress} />}

      {media?.state === 'image' && (
        <Animated.View entering={FadeIn.duration(200)}>
          <Pressable
            onPress={() => onView(media.uri)}
            onLongPress={(e) => onMenu({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY })}
            accessibilityLabel="Open image full screen"
          >
            <FittedImage uri={media.uri} style={styles.preview} />
          </Pressable>
        </Animated.View>
      )}
      {media?.state === 'audio' && (
        <Animated.View entering={FadeIn.duration(200)} style={styles.playerWrap}>
          <AudioPlayerView t={t} base64={media.base64} mime={media.mime} autoPlay />
        </Animated.View>
      )}
      {media?.state === 'error' && <Text style={[styles.error, { color: t.error }]}>{media.message}</Text>}
    </View>
  );
}

/** An image at full width, keeping its aspect ratio. */
export function FittedImage({ uri, style }: { uri: string; style?: object }) {
  const [ratio, setRatio] = useState<number | null>(null);
  return (
    <Image
      source={{ uri }}
      resizeMode="contain"
      fadeDuration={0} // Android fades every image in by default; inline media should just be there
      onLoad={(e) => {
        const { width, height } = e.nativeEvent.source;
        if (width && height) setRatio(width / height);
      }}
      style={[{ width: '100%', aspectRatio: ratio ?? 1.5 }, style]}
    />
  );
}

// One sound at a time: starting a clip pauses whichever was playing.
let active: AudioPlayer | null = null;

const clock = (s: number) => {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};

/** Material-style player: play/pause, a seekable progress track, elapsed / total. */
export function AudioPlayerView({
  t,
  base64,
  mime,
  autoPlay,
}: {
  t: Theme;
  base64: string;
  mime: string;
  autoPlay?: boolean;
}) {
  const uri = useMemo(() => cacheFile(base64, mime), [base64, mime]);
  const player = useAudioPlayer({ uri }, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);
  const [trackWidth, setTrackWidth] = useState(1);
  const started = useRef(false);

  const play = () => {
    if (active && active !== player) active.pause();
    active = player;
    if (status.didJustFinish || (status.duration > 0 && status.currentTime >= status.duration - 0.25)) {
      player.seekTo(0);
    }
    player.play();
  };

  useEffect(() => {
    if (autoPlay && status.isLoaded && !started.current) {
      started.current = true;
      play();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlay, status.isLoaded]);

  useEffect(
    () => () => {
      if (active === player) active = null;
    },
    [player],
  );

  const progress = status.duration > 0 ? Math.min(1, status.currentTime / status.duration) : 0;

  return (
    <View style={styles.player}>
      <View style={styles.roundClip}>
        <Pressable
          onPress={() => (status.playing ? player.pause() : play())}
          android_ripple={{ color: t.ripple }}
          accessibilityRole="button"
          accessibilityLabel={status.playing ? 'Pause' : 'Play'}
          style={[styles.round, styles.bigRound, { backgroundColor: t.accent }]}
        >
          {!status.isLoaded ? (
            <ActivityIndicator color={t.onAccent} />
          ) : (
            <Ionicons
              name={status.playing ? 'pause' : 'play'}
              size={22}
              color={t.onAccent}
              style={!status.playing && styles.playNudge}
            />
          )}
        </Pressable>
      </View>
      <View style={styles.flex}>
        <Pressable
          onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width || 1)}
          onPress={(e) =>
            status.duration > 0 && player.seekTo((e.nativeEvent.locationX / trackWidth) * status.duration)
          }
          hitSlop={{ top: 12, bottom: 12 }}
          accessibilityRole="adjustable"
          accessibilityLabel="Seek"
          style={styles.trackHit}
        >
          <View style={[styles.track, { backgroundColor: t.border }]}>
            <View style={[styles.trackFill, { backgroundColor: t.accent, width: `${progress * 100}%` }]} />
          </View>
          <View style={[styles.knob, { backgroundColor: t.accent, left: Math.max(0, progress * trackWidth - 6) }]} />
        </Pressable>
        <View style={styles.times}>
          <Text style={[styles.time, { color: t.muted }]}>{clock(status.currentTime)}</Text>
          <Text style={[styles.time, { color: t.muted }]}>{status.duration > 0 ? clock(status.duration) : '–:––'}</Text>
        </View>
      </View>
    </View>
  );
}

/** Full-screen image: tap anywhere or ✕ to close, save to keep it. */
export function ImageViewer({ uri, onClose, onSave }: { uri: string; onClose: () => void; onSave: () => void }) {
  const insets = useSafeAreaInsets();
  useBarOverride('#000000', true); // black bars behind the full-screen image
  return (
    <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(150)} style={styles.viewer}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close image">
        <Image source={{ uri }} resizeMode="contain" style={styles.viewerImage} />
      </Pressable>
      <View style={[styles.viewerBar, { top: insets.top + 8 }]}>
        <ViewerButton icon="close" label="Close" onPress={onClose} />
        <ViewerButton icon="download-outline" label="Save image" onPress={onSave} />
      </View>
    </Animated.View>
  );
}

function ViewerButton({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  return (
    <View style={styles.viewerButtonClip}>
      <Pressable
        onPress={onPress}
        android_ripple={{ color: 'rgba(255,255,255,0.2)' }}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={styles.viewerButton}
      >
        <Ionicons name={icon} size={22} color="#fff" />
      </Pressable>
    </View>
  );
}

function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const styles = StyleSheet.create({
  progress: { marginHorizontal: 12, marginTop: -4, marginBottom: 8 },
  card: { borderRadius: 16, overflow: 'hidden', marginVertical: 6 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 12 },
  tile: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1 },
  title: { fontSize: 15, fontWeight: '500', lineHeight: 20 },
  subtitle: { fontSize: 12, marginTop: 2 },
  round: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  roundClip: { borderRadius: 22, overflow: 'hidden' },
  bigRound: { width: 44, height: 44, borderRadius: 22 },
  playNudge: { marginLeft: 2 }, // the play triangle looks off-centre without it
  preview: { backgroundColor: 'transparent' },
  playerWrap: { paddingHorizontal: 12, paddingBottom: 12 },
  player: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  trackHit: { height: 20, justifyContent: 'center' },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  trackFill: { height: 4 },
  knob: { position: 'absolute', width: 12, height: 12, borderRadius: 6, top: 4 },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
  time: { fontSize: 12, fontVariant: ['tabular-nums'] },
  error: { fontSize: 13, paddingHorizontal: 12, paddingBottom: 12 },
  viewer: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.94)' },
  viewerImage: { width: '100%', height: '100%' },
  viewerBar: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', justifyContent: 'space-between' },
  viewerButtonClip: { borderRadius: 22, overflow: 'hidden' },
  viewerButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
});
