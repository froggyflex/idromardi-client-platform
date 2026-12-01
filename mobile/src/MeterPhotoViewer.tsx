import { useEffect, useRef, useState } from 'react';
import { Image, PixelRatio, StyleSheet, View } from 'react-native';
import type { GestureResponderEvent, StyleProp, ViewStyle } from 'react-native';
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

export default function MeterPhotoViewer({ photo, style, onInteractingChange }: {
  photo: MeterPhoto; style?: StyleProp<ViewStyle>; onInteractingChange?: (active: boolean) => void;
}) {
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [view, setView] = useState(wholePhoto);
  const viewport = useRef(wholePhoto);
  const gesture = useRef<{ touch: Touch; view: Viewport } | null>(null);
  const interacting = useRef(false);
  useEffect(() => () => {
    if (interacting.current) onInteractingChange?.(false);
  }, [onInteractingChange]);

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
    setInteracting(Boolean(touch && (touch.span !== null || viewport.current.zoom > 1)));
    gesture.current = touch ? { touch, view: viewport.current } : null;
  }

  function setInteracting(next: boolean) {
    if (interacting.current === next) return;
    interacting.current = next;
    onInteractingChange?.(next);
  }

  function cancelGesture() {
    setInteracting(false);
    gesture.current = null;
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

  function wantsGesture(event: GestureResponderEvent) {
    return event.nativeEvent.touches.length > 1 || viewport.current.zoom > 1;
  }

  return <View style={[styles.frame, style]} onLayout={({ nativeEvent: { layout } }) => {
      if (frame.width === layout.width && frame.height === layout.height) return;
      setFrame({ width: layout.width, height: layout.height });
      cancelGesture();
      setViewport(wholePhoto);
    }}>
      {fit > 0 && <Image accessible={false} source={{ uri: photo.uri }} resizeMode="contain" resizeMethod="scale"
        style={[styles.photo, { width, height, left: center.x - width / 2, top: center.y - height / 2,
          transform: [{ translateX: view.x }, { translateY: view.y }, { scale: fit * view.zoom }] }]} />}
      <View collapsable={false} accessible accessibilityRole="adjustable" accessibilityLabel="Foto del contatore"
        accessibilityHint="Allarga o avvicina due dita per cambiare lo zoom"
        accessibilityValue={{ text: `${Math.round(view.zoom * 100)}%` }}
        accessibilityActions={[{name: "increment", label: "Aumenta zoom"}, {name: "decrement", label: "Riduci zoom"}]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (fit) zoomAt(viewport.current, viewport.current.zoom * (nativeEvent.actionName === "increment" ? 1.5 : 1 / 1.5), center);
        }}
        style={StyleSheet.absoluteFill} onStartShouldSetResponder={wantsGesture} onMoveShouldSetResponder={wantsGesture}
        onResponderTerminationRequest={() => false} onResponderTerminate={cancelGesture}
        onTouchStart={recordGesture} onTouchEnd={recordGesture} onTouchMove={moveGesture}
        onTouchCancel={cancelGesture} />
  </View>;
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden', backgroundColor: '#0f172a' },
  photo: { position: 'absolute' },
});
