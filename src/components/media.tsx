import Ionicons from '@expo/vector-icons/Ionicons';
import { useAudioPlayer, useAudioPlayerStatus, type AudioPlayer } from 'expo-audio';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  Vibration,
  useWindowDimensions,
  type GestureResponderEvent,
} from 'react-native';
import {
  GestureDetector,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import { Image as ExpoImage } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import Animated, { FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { cacheFile, type MediaKind } from '../media';
import { EmojiText, LinearProgress } from './m3';
import { useBarOverride, type Color, type Theme } from '../theme';
import { displayUrl, fileName } from '../url';

export type MediaState =
  | { state: 'loading'; bytes?: number } // bytes received so far (native transport)
  | { state: 'image'; uri: string }
  | { state: 'audio'; base64: string; mime: string; autoPlay?: boolean }
  | { state: 'video'; base64: string; mime: string; autoPlay?: boolean }
  | { state: 'error'; message: string };

/**
 * An image, audio or video link, shown as a card instead of a bare link. Tap the card to
 * preview the image or start the audio right there; tap again to put it away.
 */
export function MediaCard({
  t,
  kind,
  href,
  label,
  media,
  inlineMedia,
  onToggle,
  onMenu,
  onView,
  onAutoMedia,
  mediaDimsRef,
}: {
  t: Theme;
  kind: MediaKind;
  href: string;
  label: string;
  media?: MediaState;
  inlineMedia?: boolean;
  onToggle: () => void;
  onMenu: (at: { x: number; y: number }) => void;
  onView: (uri: string) => void;
  onAutoMedia?: (href: string) => void;
  mediaDimsRef?: React.MutableRefObject<Record<string, { width: number; height: number }>>;
}) {
  const open = media && media.state !== 'error';
  const name = fileName(href);
  const subtitle = label === href || label === name ? displayUrl(href).host : name;

  // Auto-load inline media once when it first renders (useEffect so we don't setState during render).
  useEffect(() => {
    if (inlineMedia && !media && onAutoMedia) {
      onAutoMedia(href);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inlineMedia, media, onAutoMedia, href]);

  if (inlineMedia) {
    // On load error, fall through to the normal card rendering below.
    if (media?.state !== 'error') {
      const isLoading = !media || media.state === 'loading';
      const dims = mediaDimsRef?.current?.[href];
      // Reserve the final aspect-ratio height so the row never grows/shifts once
      // the image decodes — content above the viewport never pushes the user down.
      const boxStyle = dims
        ? [styles.inlinePreviewBox, { aspectRatio: dims.width / dims.height }]
        : styles.inlinePreviewBox;

      return (
        <View style={styles.inlineWrap}>
          {!!label && (
            <Text style={[styles.inlineAlt, { color: t.muted }]}>
              <EmojiText text={label} monochrome={t.monochromeEmoji} />
            </Text>
          )}
          {/* Fixed-height box so the page never jumps while loading / loading stops. */}
          <View style={boxStyle}>
            {isLoading ? (
              <View style={styles.inlineSpinnerBox}>
                <ActivityIndicator color={t.accent} style={styles.inlineLoading} />
              </View>
            ) : media?.state === 'image' ? (
              <FittedImage
                uri={media.uri}
                style={styles.inlinePreview}
                mutedColor={t.muted}
                onDims={(w, h) => {
                  if (mediaDimsRef?.current) {
                    mediaDimsRef.current[href] = { width: w, height: h };
                  }
                }}
                onPress={() => onView(media.uri)}
                onLongPress={(e) => { Vibration.vibrate(10); onMenu({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }) }}
              />
            ) : media?.state === 'audio' ? (
              <AudioPlayerView
                t={t}
                base64={media.base64}
                mime={media.mime}
                autoPlay={media.autoPlay}
                onLongPress={(e) => { Vibration.vibrate(10); onMenu({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }) }}
                inline
              />
            ) : media?.state === 'video' ? (
              <VideoPlayerView
                base64={media.base64}
                mime={media.mime}
                mutedColor={t.muted}
                style={styles.inlinePreview}
                onLongPress={(e) => { Vibration.vibrate(10); onMenu({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }) }}
                inline
              />
            ) : null}
          </View>
        </View>
      );
    }
    // fall through to the normal card below on error
  }

  return (
    <View style={[styles.card, { backgroundColor: t.surface }]}>
      <Pressable
        onPress={onToggle}
        onLongPress={(e) => { Vibration.vibrate(10); onMenu({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }) }}
        android_ripple={{ color: t.ripple }}
        accessibilityRole="button"
        accessibilityLabel={`${KIND_LABEL[kind]}: ${label}`}
        accessibilityState={{ expanded: !!open }}
        style={styles.header}
      >
        <View style={[styles.tile, { backgroundColor: t.accentSoft }]}>
          <Ionicons
            name={KIND_ICON[kind]}
            size={20}
            color={t.onAccentSoft}
          />
        </View>
        <View style={styles.flex}>
          <Text numberOfLines={2} style={[styles.title, { color: t.fg }]}>
            <EmojiText text={label} monochrome={t.monochromeEmoji} />
          </Text>
          <Text numberOfLines={1} style={[styles.subtitle, { color: t.muted }]}>
            {media?.state === 'loading' ? `Loading${media.bytes ? ` · ${formatSize(media.bytes)}` : '…'}` : subtitle}
          </Text>
        </View>
        {media?.state === 'loading' ? (
          <View style={styles.round} /> // the progress bar below says it's loading
        ) : kind !== 'image' && !open ? (
          <View style={[styles.round, { backgroundColor: t.accent }]}>
            <Ionicons name="play" size={18} color={t.onAccent} style={styles.playNudge} />
          </View>
        ) : (
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={20} color={t.muted} />
        )}
      </Pressable>
      {media?.state === 'loading' && <LinearProgress t={t} style={styles.progress} />}

      {media?.state === 'image' && (
        <FittedImage
          uri={media.uri}
          style={styles.preview}
          mutedColor={t.muted}
          onPress={() => onView(media.uri)}
          onLongPress={(e) => { Vibration.vibrate(10); onMenu({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }) }}
        />
      )}
      {media?.state === 'audio' && (
        <Animated.View entering={FadeIn.duration(200)} style={styles.playerWrap}>
          <AudioPlayerView
            t={t}
            base64={media.base64}
            mime={media.mime}
            autoPlay={media.autoPlay}
            onLongPress={(e) => { Vibration.vibrate(10); onMenu({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }) }}
          />
        </Animated.View>
      )}
      {media?.state === 'video' && (
        <Animated.View entering={FadeIn.duration(200)} style={styles.videoWrap}>
          <VideoPlayerView
            base64={media.base64}
            mime={media.mime}
            autoPlay={media.autoPlay}
            mutedColor={t.muted}
            style={styles.video}
            onLongPress={(e) => { Vibration.vibrate(10); onMenu({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }) }}
          />
        </Animated.View>
      )}
      {media?.state === 'error' && <Text style={[styles.error, { color: t.error }]}>{media.message}</Text>}
    </View>
  );
}

const KIND_ICON = { image: 'image-outline', audio: 'musical-notes-outline', video: 'film-outline' } as const;
const KIND_LABEL = { image: 'Image', audio: 'Audio', video: 'Video' } as const;

// Remember aspect ratios and decode failures by a short key (never retain multi-MB data URIs as Map keys)
// so remounted images start at their real height (or error state) with no jump.
const ratioCache = new Map<string, number>();
const failedCache = new Set<string>();
const MAX_RATIO_CACHE = 100;
function ratioKey(uri: string): string {
  return `${uri.length}:${uri.slice(0, 48)}:${uri.slice(-32)}`;
}
function rememberRatio(key: string, ratio: number) {
  failedCache.delete(key);
  ratioCache.delete(key);
  ratioCache.set(key, ratio);
  if (ratioCache.size > MAX_RATIO_CACHE) {
    const oldest = ratioCache.keys().next().value;
    if (oldest !== undefined) ratioCache.delete(oldest);
  }
}
function rememberFailure(key: string) {
  ratioCache.delete(key);
  failedCache.delete(key);
  failedCache.add(key);
  if (failedCache.size > MAX_RATIO_CACHE) {
    const oldest = failedCache.values().next().value;
    if (oldest !== undefined) failedCache.delete(oldest);
  }
}

/**
 * An image at full width, keeping its aspect ratio. expo-image, not React Native's
 * Image: it animates GIFs and WebP, and shows images at once (no fade-in).
 * Keeps zero height until the image decodes so unsupported formats (like JXL)
 * never expand into a blank box before collapsing to the error row.
 */
export function FittedImage({
  uri,
  style,
  mutedColor,
  onReady,
  onDims,
  onPress,
  onLongPress,
}: {
  uri: string;
  style?: object;
  mutedColor?: Color;
  onReady?: () => void;
  onDims?: (width: number, height: number) => void;
  onPress?: () => void;
  onLongPress?: (event: GestureResponderEvent) => void;
}) {
  const key = useMemo(() => ratioKey(uri), [uri]);
  const [ratio, setRatio] = useState<number | null>(() => ratioCache.get(key) ?? null);
  const [failed, setFailed] = useState<boolean>(() => failedCache.has(key));
  const [displayed, setDisplayed] = useState(false);
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const dimsRef = useRef(onDims);
  dimsRef.current = onDims;
  const firedFor = useRef<string | null>(null);
  const fireReady = () => {
    if (firedFor.current === key) return;
    firedFor.current = key;
    readyRef.current?.();
  };
  const prevKey = useRef(key);
  // Reset state when uri changes, and only signal readiness once revealed or failed.
  useEffect(() => {
    if (prevKey.current !== key) {
      prevKey.current = key;
      const nextFailed = failedCache.has(key);
      setRatio(ratioCache.get(key) ?? null);
      setFailed(nextFailed);
      setDisplayed(false);
      firedFor.current = null;
      if (nextFailed) fireReady();
      return;
    }
    if (failed || (displayed && ratio !== null)) fireReady();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failed, displayed, ratio, key]);

  if (failed) {
    const content = (
      <View style={[styles.unsupported, style]}>
        <Ionicons name="image-outline" size={20} color={mutedColor} />
        <Text style={[styles.unsupportedText, mutedColor ? { color: mutedColor } : null]}>
          Can&apos;t preview this format · long-press to download
        </Text>
      </View>
    );
    return onLongPress ? <Pressable onLongPress={onLongPress}>{content}</Pressable> : content;
  }
  const image = (
    <ExpoImage
      source={{ uri }}
      contentFit="contain"
      transition={0}
      onLoad={(e) => {
        const { width, height } = e.source;
        const r = width && height ? width / height : 1.5;
        rememberRatio(key, r);
        setRatio(r);
        dimsRef.current?.(width, height);
      }}
      onDisplay={() => setDisplayed(true)}
      onError={() => {
        rememberFailure(key);
        setFailed(true);
      }}
      style={[{ width: '100%', aspectRatio: ratio ?? 1.5 }, style]}
    />
  );
  return (
    <View collapsable={false} style={ratio === null ? styles.probeWrap : undefined}>
      {onPress || onLongPress ? (
        <Pressable
          onPress={onPress}
          onLongPress={onLongPress}
          accessibilityLabel={onPress ? 'Open image full screen' : undefined}
        >
          {image}
        </Pressable>
      ) : (
        image
      )}
    </View>
  );
}

/** Video with the system's own controls (play, seek, full screen). Players want a file. */
export function VideoPlayerView({
  base64,
  mime,
  autoPlay,
  mutedColor,
  style,
  onLongPress,
}: {
  base64: string;
  mime: string;
  autoPlay?: boolean;
  mutedColor?: Color;
  style?: object;
  onLongPress?: (event: GestureResponderEvent) => void;
  inline?: boolean;
}) {
  const uri = useMemo(() => cacheFile(base64, mime), [base64, mime]);
  const [ratio, setRatio] = useState(16 / 9);
  const [failed, setFailed] = useState(false);
  const player = useVideoPlayer(uri, (p) => {
    if (autoPlay) p.play();
  });
  useEffect(() => {
    const sub = player.addListener('videoTrackChange', ({ videoTrack }) => {
      const size = videoTrack?.size;
      if (size?.width && size.height) setRatio(size.width / size.height);
    });
    const statusSub = player.addListener('statusChange', ({ status }) => {
      if (status === 'error') setFailed(true);
    });
    return () => {
      sub.remove();
      statusSub.remove();
    };
  }, [player]);
  if (failed) {
    const content = (
      <View style={[styles.unsupported, style]}>
        <Ionicons name="film-outline" size={20} color={mutedColor} />
        <Text style={[styles.unsupportedText, mutedColor ? { color: mutedColor } : null]}>
          Can&apos;t play this video · long-press to download
        </Text>
      </View>
    );
    return onLongPress ? <Pressable onLongPress={onLongPress}>{content}</Pressable> : content;
  }
  return (
    <VideoView
      player={player}
      nativeControls
      contentFit="contain"
      fullscreenOptions={{ enable: true }}
      style={[{ width: '100%', aspectRatio: ratio, backgroundColor: '#000' }, style]}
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
  onLongPress,
  inline: inlineMode = false,
}: {
  t: Theme;
  base64: string;
  mime: string;
  autoPlay?: boolean;
  onLongPress?: (event: GestureResponderEvent) => void;
  inline?: boolean;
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

  if (status.error) {
    const content = (
      <View style={styles.unsupported}>
        <Ionicons name="musical-notes-outline" size={20} color={t.muted} />
        <Text style={[styles.unsupportedText, { color: t.muted }]}>
          Can&apos;t play this audio · long-press to download
        </Text>
      </View>
    );
    return onLongPress ? <Pressable onLongPress={onLongPress}>{content}</Pressable> : content;
  }

  const progress = status.duration > 0 ? Math.min(1, status.currentTime / status.duration) : 0;

  const playerBody = (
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

  return inlineMode ? (
    playerBody
  ) : (
    <Animated.View entering={FadeIn.duration(200)} style={styles.playerWrap}>
      {playerBody}
    </Animated.View>
  );
}

const MAX_ZOOM = 5;
const DOUBLE_TAP_ZOOM = 2.5;

/**
 * Full-screen image. Pinch to zoom (around your fingers), drag to look around while
 * zoomed, double-tap to zoom in there or back out. ✕ or back closes; save keeps it
 * (the button turns into a check: toasts sit underneath the viewer).
 */
export function ImageViewer({
  uri,
  onClose,
  onSave,
}: {
  uri: string;
  onClose: () => void;
  onSave: () => Promise<boolean>;
}) {
  const [saved, setSaved] = useState<'idle' | 'saving' | 'done'>('idle');
  const save = async () => {
    if (saved !== 'idle') return;
    setSaved('saving');
    const ok = await onSave();
    setSaved(ok ? 'done' : 'idle');
  };
  const insets = useSafeAreaInsets();
  useBarOverride('#000000', true); // black bars behind the full-screen image
  const { width: W, height: H } = useWindowDimensions();
  // The image's size on screen at 1x ("contain"), to know how far it can be dragged.
  const fitW = useSharedValue(W);
  const fitH = useSharedValue(H);
  const scale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const start = useSharedValue({ scale: 1, x: 0, y: 0 });
  // 0 = undecided, 1 = horizontal, 2 = vertical. Locks panning to the dominant
  // axis so a mostly-vertical drag doesn't drift sideways (and vice versa).
  const panAxis = useSharedValue(0);

  const settle = { duration: 280, dampingRatio: 1 };
  // Keep the zoomed image covering the screen: no dragging it off into black.
  const clampTo = (x: number, y: number, s: number) => {
    'worklet';
    const maxX = Math.max(0, (fitW.get() * s - W) / 2);
    const maxY = Math.max(0, (fitH.get() * s - H) / 2);
    return { x: Math.min(maxX, Math.max(-maxX, x)), y: Math.min(maxY, Math.max(-maxY, y)) };
  };
  const snapBack = () => {
    'worklet';
    if (scale.get() <= 1) {
      scale.set(withSpring(1, settle));
      tx.set(withSpring(0, settle));
      ty.set(withSpring(0, settle));
      return;
    }
    if (scale.get() > MAX_ZOOM) scale.set(withSpring(MAX_ZOOM, settle));
    const { x, y } = clampTo(tx.get(), ty.get(), Math.min(scale.get(), MAX_ZOOM));
    tx.set(withSpring(x, settle));
    ty.set(withSpring(y, settle));
  };

  const pinch = usePinchGesture({
    onBegin: () => {
      'worklet';
      start.set({ scale: scale.get(), x: tx.get(), y: ty.get() });
      panAxis.set(0);
    },
    onUpdate: (e) => {
      'worklet';
      const from = start.get();
      // A little give past the limits, settled on release.
      const next = Math.min(MAX_ZOOM * 1.3, Math.max(0.7, from.scale * e.scale));
      // Zoom around the fingers: the point under them stays under them.
      const fx = e.focalX - W / 2;
      const fy = e.focalY - H / 2;
      const k = next / from.scale;
      scale.set(next);
      tx.set(fx - (fx - from.x) * k);
      ty.set(fy - (fy - from.y) * k);
    },
    onDeactivate: snapBack,
  });

  const pan = usePanGesture({
    minPointers: 1,
    onBegin: () => {
      'worklet';
      start.set({ scale: scale.get(), x: tx.get(), y: ty.get() });
    },
    onUpdate: (e) => {
      'worklet';
      if (scale.get() <= 1) return; // nothing to look around at 1x
      const from = start.get();
      const dx = e.translationX;
      const dy = e.translationY;
      const adx = Math.abs(dx);
      const ady = Math.abs(dy);
      // Lock to the dominant axis once the drag is intentional, so a vertical
      // scroll doesn't drift sideways. A small slop ignores tiny jitter.
      if (panAxis.get() === 0 && Math.max(adx, ady) > 6) {
        panAxis.set(adx > ady * 1.2 ? 1 : ady > adx * 1.2 ? 2 : 0);
      }
      const axis = panAxis.get();
      const nx = axis === 2 ? from.x : from.x + dx;
      const ny = axis === 1 ? from.y : from.y + dy;
      tx.set(nx);
      ty.set(ny);
    },
    onDeactivate: (e) => {
      'worklet';
      if (scale.get() <= 1) return;
      // Carry the flick a little, then keep it within the image.
      tx.set(tx.get() + e.velocityX * 0.08);
      ty.set(ty.get() + e.velocityY * 0.08);
      snapBack();
    },
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onActivate: (e) => {
      'worklet';
      if (scale.get() > 1.05) {
        scale.set(withSpring(1, settle));
        tx.set(withSpring(0, settle));
        ty.set(withSpring(0, settle));
        return;
      }
      // Zoom in on the tapped point.
      const s = DOUBLE_TAP_ZOOM;
      const { x, y } = clampTo(-(e.x - W / 2) * (s - 1), -(e.y - H / 2) * (s - 1), s);
      scale.set(withSpring(s, settle));
      tx.set(withSpring(x, settle));
      ty.set(withSpring(y, settle));
    },
  });
  const gesture = useSimultaneousGestures(pinch, pan, doubleTap);

  const imageStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.get() }, { translateY: ty.get() }, { scale: scale.get() }],
  }));

  return (
    <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(150)} style={styles.viewer}>
      <GestureDetector gesture={gesture}>
        <Animated.View style={StyleSheet.absoluteFill} accessibilityLabel="Image">
          <Animated.View style={[StyleSheet.absoluteFill, imageStyle]}>
            <ExpoImage
              source={{ uri }}
              contentFit="contain"
              transition={0}
              // Its own decoded copy: the card underneath shows the same image, and an
              // animated GIF shared between two views only plays (or shows) in one.
              cachePolicy="none"
              recyclingKey="viewer"
              autoplay
              allowDownscaling={false}
              onLoad={(e) => {
                const { width, height } = e.source;
                if (!width || !height) return;
                const fit = Math.min(W / width, H / height);
                fitW.set(width * fit);
                fitH.set(height * fit);
              }}
              style={styles.viewerImage}
            />
          </Animated.View>
        </Animated.View>
      </GestureDetector>
      <View style={[styles.viewerBar, { top: insets.top + 8 }]}>
        <ViewerButton icon="close" label="Close" onPress={onClose} />
        <ViewerButton
          icon={saved === 'done' ? 'checkmark' : 'download-outline'}
          label={saved === 'done' ? 'Saved' : 'Save image'}
          onPress={save}
        />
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
  probeWrap: { height: 0, overflow: 'hidden' },
  preview: { backgroundColor: 'transparent' },
  playerWrap: { paddingHorizontal: 12, paddingBottom: 12 },
  videoWrap: { paddingHorizontal: 12, paddingBottom: 12 },
  video: { borderRadius: 12, overflow: 'hidden' },
  player: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  trackHit: { height: 20, justifyContent: 'center' },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  trackFill: { height: 4 },
  knob: { position: 'absolute', width: 12, height: 12, borderRadius: 6, top: 4 },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
  time: { fontSize: 12, fontVariant: ['tabular-nums'] },
  error: { fontSize: 13, paddingHorizontal: 12, paddingBottom: 12 },
  unsupported: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 18 },
  unsupportedText: { fontSize: 13 },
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
  inlineWrap: { marginVertical: 6 },
  inlineAlt: { fontSize: 12, marginBottom: 4, marginLeft: 4 },
  inlinePreview: { width: '100%', borderRadius: 12, overflow: 'hidden', marginBottom: 6 },
  inlinePreviewBox: { width: '100%', borderRadius: 12, overflow: 'hidden', minHeight: 100 },
  inlineSpinnerBox: { width: '100%', height: 100, alignItems: 'center', justifyContent: 'center' },
  inlineLoading: { marginBottom: 0 },
});
