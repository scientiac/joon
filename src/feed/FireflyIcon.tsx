import { StyleSheet, View } from 'react-native';
import type { Color } from '../theme';

/**
 * Minimal geometric firefly icon drawn with Views so Joon needs no SVG dependency
 * and stays 100% Expo Go compatible. Uses theme roles only (no emojis, no literals).
 */
export function FireflyIcon({ size = 20, color, glowColor }: { size?: number; color: Color; glowColor?: Color }) {
  const stroke = Math.max(1.25, Math.round(size * 0.08 * 10) / 10);
  const tail = glowColor ?? color;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
    >
      {/* Left wing */}
      <View
        style={[
          styles.wing,
          {
            width: size * 0.44,
            height: size * 0.24,
            borderRadius: size * 0.14,
            borderWidth: stroke,
            borderColor: color,
            top: size * 0.25,
            left: size * 0.06,
            transform: [{ rotate: '-28deg' }],
          },
        ]}
      />
      {/* Right wing */}
      <View
        style={[
          styles.wing,
          {
            width: size * 0.44,
            height: size * 0.24,
            borderRadius: size * 0.14,
            borderWidth: stroke,
            borderColor: color,
            top: size * 0.25,
            right: size * 0.06,
            transform: [{ rotate: '28deg' }],
          },
        ]}
      />
      {/* Thorax / head */}
      <View
        style={{
          position: 'absolute',
          width: size * 0.22,
          height: size * 0.34,
          borderRadius: size * 0.12,
          borderWidth: stroke,
          borderColor: color,
          top: size * 0.24,
        }}
      />
      {/* Antennae */}
      <View
        style={{
          position: 'absolute',
          width: stroke,
          height: size * 0.18,
          backgroundColor: color,
          top: size * 0.1,
          left: size * 0.39,
          borderRadius: stroke,
          transform: [{ rotate: '-26deg' }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          width: stroke,
          height: size * 0.18,
          backgroundColor: color,
          top: size * 0.1,
          right: size * 0.39,
          borderRadius: stroke,
          transform: [{ rotate: '26deg' }],
        }}
      />
      {/* Lit tail lantern */}
      <View
        style={{
          position: 'absolute',
          width: size * 0.26,
          height: size * 0.26,
          borderRadius: size * 0.13,
          backgroundColor: tail,
          bottom: size * 0.14,
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wing: { position: 'absolute', backgroundColor: 'transparent' },
});
