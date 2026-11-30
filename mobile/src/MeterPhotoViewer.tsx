import { SymbolView } from 'expo-symbols';
import { useRef, useState } from 'react';
import { Image, PixelRatio, Pressable, StyleSheet, Text, View } from 'react-native';
import type { GestureResponderEvent } from 'react-native';
import type { MeterPhoto } from './meter-camera';

type Point = { x: number; y: number };
type Viewport = Point & { zoom: number };
type Touch = { center: Point; span: number | null };
const wholePhoto: Viewport = { x: 0, y: 0, zoom: 1 };
const maxZoom = 6;

function measureTouch({ nativeEvent: { touches } }: GestureResponderEvent): Touch | null {
  const [first, second, extra] = touches;
  if (!first || extra) return null;
  if (!second) return { center: { x: first.locationX, y: first.locationY }, span: null };
  const span = Math.hypot(second.locationX - first.locationX, second.locationY - first.locationY);
  return span > 0 ? {
    center: { x: (first.locationX + second.locationX) / 2, y: (first.locationY + second.locationY) / 2 },
    span,
  } : null;
}

export default function MeterPhotoViewer({ photo, onClose }: { photo: MeterPhoto; onClose: () => void }) {
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [view, setView] = useState(wholePhoto);
  const viewport = useRef(wholePhoto);
  const gesture = useRef<{ touch: Touch; view: Viewport } | null>(null);

  // Lay the image out at native pixel density so zoom can show the JPEG's detail.
  const density = PixelRatio.get();
  const width = photo.width / density;
  const height = photo.height / density;
  const fit = Math.min(frame.width / width, frame.height / height);
  const center = { x: frame.width / 2, y: frame.height / 2 };

  function setViewport(next: Viewport) {
    viewport.current = next;
    setView(next);
  }

  function zoomAt(previous: Viewport, requested: number, anchor: Point, target = anchor) {
    const zoom = Math.max(1, Math.min(maxZoom, requested));
    const ratio = zoom / previous.zoom;
    const x = target.x - center.x - (anchor.x - center.x - previous.x) * ratio;
    const y = target.y - center.y - (anchor.y - center.y - previous.y) * ratio;
    const maxX = Math.max(0, (width * fit * zoom - frame.width) / 2);
    const maxY = Math.max(0, (height * fit * zoom - frame.height) / 2);
    setViewport({ zoom, x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) });
  }

  function recordGesture(event: GestureResponderEvent) {
    const touch = measureTouch(event);
    gesture.current = touch ? { touch, view: viewport.current } : null;
  }

  function moveGesture(event: GestureResponderEvent) {
    const next = measureTouch(event);
    const start = gesture.current;
    if (!next || !start || (start.touch.span === null) !== (next.span === null)) {
      gesture.current = next ? { touch: next, view: viewport.current } : null;
      return;
    }
    const ratio = next.span && start.touch.span ? next.span / start.touch.span : 1;
    zoomAt(start.view, start.view.zoom * ratio, start.touch.center, next.center);
  }

  return <View style={styles.screen}>
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="Torna alla lettura" style={styles.close} onPress={onClose}>
        <SymbolView name={{ ios: 'xmark', android: 'close', web: 'close' }} tintColor="#fff" size={20} />
      </Pressable>
      <Text style={styles.title}>Foto contatore</Text>
    </View>
    <View style={styles.frame} onLayout={({ nativeEvent: { layout } }) => {
      if (frame.width === layout.width && frame.height === layout.height) return;
      setFrame({ width: layout.width, height: layout.height });
      gesture.current = null;
      setViewport(wholePhoto);
    }}>
      {fit > 0 && <Image accessibilityLabel="Foto del contatore" source={{ uri: photo.uri }} resizeMode="contain" resizeMethod="scale"
        style={[styles.photo, { width, height, left: center.x - width / 2, top: center.y - height / 2,
          transform: [{ translateX: view.x }, { translateY: view.y }, { scale: fit * view.zoom }] }]} />}
      <View collapsable={false} style={StyleSheet.absoluteFill} onTouchStart={recordGesture} onTouchEnd={recordGesture}
        onTouchMove={moveGesture} onTouchCancel={() => { gesture.current = null; }} />
    </View>
    <View style={styles.controls}>
      <Pressable accessibilityRole="button" accessibilityLabel="Riduci zoom foto" disabled={view.zoom === 1 || !fit}
        style={[styles.zoomButton, view.zoom === 1 && styles.disabled]} onPress={() => zoomAt(viewport.current, viewport.current.zoom / 1.5, center)}>
        <SymbolView name={{ ios: 'minus', android: 'remove', web: 'remove' }} tintColor="#fff" size={21} />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Mostra foto intera" accessibilityValue={{ text: `${Math.round(view.zoom * 100)}%` }}
        onPress={() => setViewport(wholePhoto)} style={styles.resetZoom}>
        <Text style={styles.zoomText}>{Math.round(view.zoom * 100)}%</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Aumenta zoom foto" disabled={view.zoom === maxZoom || !fit}
        style={[styles.zoomButton, view.zoom === maxZoom && styles.disabled]} onPress={() => zoomAt(viewport.current, viewport.current.zoom * 1.5, center)}>
        <SymbolView name={{ ios: 'plus', android: 'add', web: 'add' }} tintColor="#fff" size={21} />
      </Pressable>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0f172a' },
  header: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: 12, gap: 8 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { color: '#fff', fontSize: 18, fontWeight: '700' },
  frame: { flex: 1, overflow: 'hidden', backgroundColor: '#000' },
  photo: { position: 'absolute' },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, paddingVertical: 12 },
  zoomButton: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: '#334155' },
  resetZoom: { minWidth: 74, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  zoomText: { color: '#fff', fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
  disabled: { opacity: 0.4 },
});
