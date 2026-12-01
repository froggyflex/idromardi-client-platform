import { SymbolView } from "expo-symbols";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import MeterCamera from "./MeterCamera";
import MeterPhotoViewer from "./MeterPhotoViewer";
import { prepareMeterPhoto, type MeterPhoto } from "./meter-camera";
import { readingPhotoPreview, removeTemporaryPhoto, type SavedPhoto } from "./reading-photos";

export default function ReadingPhotoModal({ initialPhoto, onClose, onAttach }: {
  initialPhoto?: SavedPhoto;
  onClose: () => void;
  onAttach: (photo: MeterPhoto, capturedAt: string) => Promise<void>;
}) {
  const [photo, setPhoto] = useState(initialPhoto ? readingPhotoPreview(initialPhoto) : null);
  const [capturedAt, setCapturedAt] = useState(initialPhoto?.capturedAt ?? "");
  const [stage, setStage] = useState<"camera" | "review">(initialPhoto ? "review" : "camera");
  const [busy, setBusy] = useState(false);
  const [zooming, setZooming] = useState(false);
  const [error, setError] = useState("");
  const temporary = useRef<string | null>(null);
  const active = useRef(false);
  const working = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; void removeTemporaryPhoto(temporary.current); };
  }, []);

  function replace(next: MeterPhoto) {
    void removeTemporaryPhoto(temporary.current);
    temporary.current = next.uri;
    setPhoto(next);
  }

  function back() {
    if (working.current) return;
    if (stage !== "review" && photo) setStage("review");
    else onClose();
  }

  async function edit(rotation?: number) {
    if (!photo || working.current) return;
    if (rotation === undefined && !temporary.current) { onClose(); return; }
    working.current = true;
    setBusy(true);
    setError("");
    try {
      if (rotation === undefined) await onAttach(photo, capturedAt);
      else {
        const result = await prepareMeterPhoto(photo, rotation);
        if (active.current) replace(result);
        else await removeTemporaryPhoto(result.uri);
      }
    } catch (failure) {
      if (active.current) setError(failure instanceof Error ? failure.message : "Impossibile usare la foto. Riprova.");
    } finally {
      working.current = false;
      if (active.current) setBusy(false);
    }
  }

  return <Modal animationType="slide" onRequestClose={back}>
    <SafeAreaProvider><SafeAreaView style={[styles.shell, stage !== "review" && styles.dark]}>
      <StatusBar style={stage === "review" ? "dark" : "light"} />
      {stage === "camera" || !photo ? <MeterCamera onCancel={back} onCapture={result => {
        replace(result);
        setCapturedAt(new Date().toISOString());
        setStage("review");
      }} /> :
        <ScrollView scrollEnabled={!zooming} contentContainerStyle={styles.content}>
          <Text accessibilityRole="header" style={styles.title}>Foto contatore</Text>
          <Text style={styles.copy}>Controlla le cifre. Allarga due dita per ingrandire la foto.</Text>
          <MeterPhotoViewer key={photo.uri} photo={photo} style={styles.preview} onInteractingChange={setZooming} />
          <View style={styles.row}>
            <Pressable accessibilityRole="button" accessibilityLabel="Ripeti foto" style={styles.tool} disabled={busy}
              onPress={() => { setError(""); setStage("camera"); }}>
              <SymbolView name={{ ios: "arrow.counterclockwise", android: "replay", web: "replay" }} tintColor="#162445" size={23} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Ruota foto a sinistra" style={styles.tool} disabled={busy}
              onPress={() => void edit(-90)}><Text style={styles.action}>↶ 90°</Text></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Ruota foto a destra" style={styles.tool} disabled={busy}
              onPress={() => void edit(90)}><Text style={styles.action}>↷ 90°</Text></Pressable>
          </View>
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          <Pressable accessibilityRole="button" accessibilityLabel="Allega foto" accessibilityState={{ disabled: busy }} disabled={busy}
            style={styles.attach} onPress={() => void edit()}>
            {busy ? <ActivityIndicator color="white" /> : <SymbolView name={{ ios: "checkmark.square", android: "check_box", web: "check_box" }}
              tintColor="white" size={22} />}
            <Text style={styles.attachLabel}>Allega foto</Text>
          </Pressable>
          <Pressable accessibilityRole="button" style={styles.tool} disabled={busy} onPress={onClose}><Text style={styles.action}>Annulla</Text></Pressable>
        </ScrollView>}
    </SafeAreaView></SafeAreaProvider>
  </Modal>;
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: "#f5f7fb" }, dark: { backgroundColor: "#0f172a" },
  content: { flexGrow: 1, padding: 16, gap: 10, maxWidth: 660, width: "100%", alignSelf: "center" },
  title: { color: "#162445", fontSize: 24, fontWeight: "800" }, copy: { color: "#465571", fontSize: 15 },
  preview: { flex: 1, minHeight: 200, borderRadius: 12 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tool: { minHeight: 48, minWidth: 48, alignItems: "center", justifyContent: "center", paddingHorizontal: 10,
    borderRadius: 9, backgroundColor: "white", borderWidth: 1, borderColor: "#a8b6ce" },
  action: { fontWeight: "700", color: "#162445" },
  attach: { minHeight: 50, borderRadius: 11, backgroundColor: "#ac1632", justifyContent: "center", alignItems: "center",
    flexDirection: "row", gap: 8 },
  attachLabel: { color: "white", fontSize: 16, fontWeight: "700" },
  error: { padding: 12, backgroundColor: "#fbe6ea", color: "#85162c", borderRadius: 8 },
});
