import { CameraView, useCameraPermissions } from 'expo-camera';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import type { GestureResponderEvent } from 'react-native';
import { prepareMeterPhoto } from './meter-camera';
import type { MeterPhoto } from './meter-camera';
import { removeTemporaryPhoto } from './reading-photos';

function touchDistance(event: GestureResponderEvent) {
  const [first, second, extra] = event.nativeEvent.touches;
  if (!first || !second || extra) return null;
  return Math.hypot(first.pageX - second.pageX, first.pageY - second.pageY);
}

export default function MeterCamera({ onCapture, onCancel }: {
  onCapture: (photo: MeterPhoto) => void;
  onCancel: () => void;
}) {
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const mounted = useRef(false);
  const capturing = useRef(false);
  const permissionRequested = useRef(false);
  const zoomValue = useRef(0);
  const pinch = useRef<{ distance: number; zoom: number } | null>(null);
  const [zoom, setZoom] = useState(0);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    mounted.current = true;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void getPermission().catch(() => {});
    });
    return () => { mounted.current = false; subscription.remove(); };
  }, [getPermission]);

  const allowCamera = useCallback(async () => {
    setError('');
    try { await requestPermission(); }
    catch { if (mounted.current) setError('Impossibile richiedere l’accesso alla fotocamera.'); }
  }, [requestPermission]);

  useEffect(() => {
    if (permission?.status === 'undetermined' && !permissionRequested.current) {
      permissionRequested.current = true;
      void allowCamera();
    }
  }, [allowCamera, permission?.status]);

  function adjustZoom(value: number) {
    if (!ready || capturing.current) return;
    zoomValue.current = Math.max(0, Math.min(1, value));
    setZoom(zoomValue.current);
  }

  function beginPinch(event: GestureResponderEvent) {
    const distance = touchDistance(event);
    pinch.current = distance ? { distance, zoom: zoomValue.current } : null;
  }

  function movePinch(event: GestureResponderEvent) {
    const distance = touchDistance(event);
    if (distance && pinch.current) {
      adjustZoom(pinch.current.zoom + Math.log2(distance / pinch.current.distance) * 0.22);
    }
  }

  async function takePhoto() {
    if (!camera.current || !ready || capturing.current) return;
    capturing.current = true;
    setBusy(true);
    setError('');
    let raw: MeterPhoto | undefined;
    try {
      raw = await camera.current.takePictureAsync({ quality: 0.9, exif: false });
      if (!raw?.uri) throw new Error('Scatto non riuscito. Riprova.');
      const photo = await prepareMeterPhoto(raw);
      if (mounted.current) onCapture(photo);
      else await removeTemporaryPhoto(photo.uri);
    } catch (error) {
      if (mounted.current) setError((error as Error).message || 'Scatto non riuscito. Riprova.');
    } finally {
      await removeTemporaryPhoto(raw?.uri);
      capturing.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const canCapture = !!permission?.granted && ready && !busy;
  return <View style={styles.screen}>
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="Chiudi fotocamera" onPress={onCancel} style={styles.iconButton}>
        <SymbolView name={{ ios: 'xmark', android: 'close', web: 'close' }} size={20} tintColor="#fff" />
      </Pressable>
      <Text style={styles.title}>Foto contatore</Text>
    </View>
    {permission?.granted ? <>
      <View style={styles.preview}>
        <CameraView ref={camera} style={StyleSheet.absoluteFill} facing="back" mode="picture" zoom={zoom}
          onCameraReady={() => setReady(true)} onMountError={({ message }) => { setReady(false); setError(message); }} />
        <View collapsable={false} style={StyleSheet.absoluteFill} onTouchStart={beginPinch} onTouchMove={movePinch}
          onTouchEnd={beginPinch} onTouchCancel={() => { pinch.current = null; }} />
        {!ready && !error && <ActivityIndicator color="#fff" style={styles.cameraLoading} />}
      </View>
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      <View style={styles.controls}>
        <Pressable accessibilityRole="button" accessibilityLabel="Riduci zoom" disabled={!canCapture || zoom === 0}
          onPress={() => adjustZoom(zoomValue.current - 0.08)} style={[styles.zoomButton, (!canCapture || zoom === 0) && styles.disabled]}>
          <SymbolView name={{ ios: 'minus', android: 'remove', web: 'remove' }} size={22} tintColor="#fff" />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Scatta foto" disabled={!canCapture} onPress={() => void takePhoto()}
          style={[styles.shutter, !canCapture && !busy && styles.disabled]}>
          {busy ? <ActivityIndicator color="#fff" /> : <View style={styles.shutterCenter} />}
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Aumenta zoom" disabled={!canCapture || zoom === 1}
          onPress={() => adjustZoom(zoomValue.current + 0.08)} style={[styles.zoomButton, (!canCapture || zoom === 1) && styles.disabled]}>
          <SymbolView name={{ ios: 'plus', android: 'add', web: 'add' }} size={22} tintColor="#fff" />
        </Pressable>
      </View>
    </> : <View style={styles.permission}>
      {!permission ? <ActivityIndicator color="#fff" /> : <>
        <Text style={styles.hint}>Consenti l’accesso alla fotocamera per fotografare il contatore.</Text>
        <Pressable accessibilityRole="button" style={styles.permissionAction} onPress={() => {
          if (permission.canAskAgain) void allowCamera();
          else void Linking.openSettings().catch(() => setError('Apri le impostazioni del dispositivo e consenti l’accesso alla fotocamera.'));
        }}>
          <Text style={styles.hint}>{permission.canAskAgain ? 'Consenti accesso' : 'Apri impostazioni'}</Text>
        </Pressable>
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      </>}
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0f172a' },
  header: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { color: '#fff', fontSize: 18, fontWeight: '700' },
  preview: { flex: 1, justifyContent: 'center', backgroundColor: '#000' },
  cameraLoading: { alignSelf: 'center' },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 28, paddingVertical: 18 },
  zoomButton: { width: 48, height: 48, borderRadius: 24, justifyContent: 'center', alignItems: 'center', backgroundColor: '#334155' },
  shutter: { width: 66, height: 66, borderRadius: 33, borderWidth: 3, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  shutterCenter: { width: 52, height: 52, borderRadius: 26, backgroundColor: '#fff' },
  disabled: { opacity: 0.4 },
  error: { color: '#fecaca', paddingHorizontal: 16, paddingTop: 8, textAlign: 'center' },
  permission: { flex: 1, gap: 16, alignItems: 'center', justifyContent: 'center', padding: 24 },
  hint: { color: '#fff', fontSize: 15, lineHeight: 22, textAlign: 'center' },
  permissionAction: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 10, backgroundColor: '#1d4ed8' },
});
