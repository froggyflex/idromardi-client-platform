import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Animated, Modal, PanResponder, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { Directory, File, Paths } from "expo-file-system";
import { randomUUID } from "expo-crypto";
import { SymbolView } from "expo-symbols";
import Pdf from "react-native-pdf";
import { downloadBill, listBills, type BillDocument, type Session } from "./api";
import { saveBillPdf } from "./bill-download";
import { billPdfFilename, billTitle, billYear, filterBills } from "./bills";
import { formatDate } from "./reading";

const pageSize = 10;
const downloadIcon = { ios: "arrow.down.to.line", android: "download", web: "download" } as const;
type PdfAction = "open" | "save";
type PdfFeedback = { key: string; error: boolean; message: string };

function removePreview(directory: Directory | null) {
  try { if (directory?.exists) directory.delete(); } catch { /* The system can also clear the private cache. */ }
}

function BillFeedback({ feedback }: { feedback: PdfFeedback }) {
  return <Text accessibilityRole={feedback.error ? "alert" : undefined} accessibilityLiveRegion="polite"
    style={[styles.body, feedback.error ? styles.feedbackError : styles.feedbackSuccess]}>{feedback.message}</Text>;
}

function BillPreview({ uri, title, saving, feedback, onSave, onClose }: {
  uri: string; title: string; saving: boolean; feedback: PdfFeedback | null;
  onSave: () => void; onClose: () => void;
}) {
  const [unreadable, setUnreadable] = useState(false);
  const [offset] = useState(() => new Animated.Value(0));
  const source = useMemo(() => ({ uri, cache: false }), [uri]);
  const swipe = useMemo(() => {
    const reset = () => Animated.spring(offset, { toValue: 0, overshootClamping: true, useNativeDriver: true }).start();
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, { dx, dy, numberActiveTouches }) =>
        numberActiveTouches === 1 && dy > 12 && dy > Math.abs(dx),
      onPanResponderGrant: () => offset.stopAnimation(),
      onPanResponderMove: (_, { dy }) => offset.setValue(Math.max(0, dy)),
      onPanResponderRelease: (_, { dx, dy, vy }) => {
        if (dy > Math.abs(dx) && (dy >= 90 || (dy >= 45 && vy >= 0.7))) onClose();
        else reset();
      },
      onPanResponderTerminate: reset,
    });
  }, [offset, onClose]);

  return <Modal animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
    <SafeAreaProvider style={styles.previewShell}>
      <Animated.View style={[styles.previewShell, { transform: [{ translateY: offset }] }]}>
        <SafeAreaView style={styles.previewShell}>
          <View style={styles.previewTop} {...swipe.panHandlers}>
            <View accessible={false} style={styles.dragHandle} />
            <Text accessibilityRole="header" numberOfLines={2} style={styles.previewTitle}>{title}</Text>
          </View>
          <View style={styles.preview}>
            {unreadable ? <Text style={styles.previewMessage} accessibilityRole="alert">Il PDF non è leggibile.</Text> :
              <Pdf source={source} trustAllCerts={false} style={styles.preview} onError={() => setUnreadable(true)} />}
          </View>
          <View style={styles.previewFooter}>
            <View style={styles.previewControls}>
              {feedback && <BillFeedback feedback={feedback} />}
              <View style={styles.previewActions}>
                <Pressable accessibilityRole="button" accessibilityLabel="Chiudi PDF" onPress={onClose}
                  style={({ pressed }) => [styles.previewAction, styles.previewClose, pressed && styles.previewPressed]}>
                  <SymbolView name={{ ios: "xmark", android: "close", web: "close" }} size={18} tintColor="#162445" />
                  <Text style={styles.previewActionLabel}>Chiudi</Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel="Scarica PDF" disabled={saving}
                  accessibilityState={{ busy: saving, disabled: saving }} onPress={onSave}
                  style={({ pressed }) => [styles.previewAction, styles.previewDownload, pressed && styles.previewPressed]}>
                  {saving ? <ActivityIndicator color="white" /> : <SymbolView name={downloadIcon} size={20} tintColor="white" />}
                  <Text style={[styles.previewActionLabel, styles.previewDownloadLabel]}>{saving ? "Salvataggio…" : "Scarica PDF"}</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </SafeAreaView>
      </Animated.View>
    </SafeAreaProvider>
  </Modal>;
}

export default function BillDocuments({ session, supplyId, onError }: {
  session: Session;
  supplyId: string;
  onError: (failure: unknown, session: Session, report: (message: string) => void) => Promise<void>;
}) {
  const [bills, setBills] = useState<BillDocument[] | null>(null);
  const [search, setSearch] = useState("");
  const [year, setYear] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [requestNumber, setRequestNumber] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<PdfFeedback | null>(null);
  const [busy, setBusy] = useState<{ key: string; action: PdfAction } | null>(null);
  const [preview, setPreview] = useState<{ bill: BillDocument; key: string; file: File } | null>(null);
  const request = useRef<AbortController | null>(null);
  const previewDirectory = useRef<Directory | null>(null);
  const closePreview = useCallback(() => {
    request.current?.abort();
    request.current = null;
    setBusy(null);
    setPreview(null);
    setFeedback(null);
  }, []);
  useEffect(() => {
    let active = true;
    listBills(session.token, supplyId, () => active).then(result => {
      if (active) setBills(result.bills);
    }).catch(failure => {
      if (active) return onError(failure, session, setError);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [session, supplyId, requestNumber, onError]);

  useEffect(() => () => {
    request.current?.abort();
    request.current = null;
    removePreview(previewDirectory.current);
    previewDirectory.current = null;
  }, []);
  useEffect(() => {
    if (preview) return;
    removePreview(previewDirectory.current);
    previewDirectory.current = null;
  }, [preview]);

  const years = useMemo(() => [...new Set((bills ?? []).map(billYear).filter(Boolean))].sort().reverse(), [bills]);
  const matches = useMemo(() => filterBills(bills ?? [], search, years.includes(year) ? year : ""), [bills, search, year, years]);

  function reload() {
    setFeedback(null); setError(""); setLoading(true);
    setRequestNumber(value => value + 1);
  }

  async function handlePdf(bill: BillDocument, action: PdfAction, cachedFile?: File) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const isCurrent = () => request.current === controller;
    const key = `${bill.source}:${bill.id}`;
    const timeoutError = new Error("Il PDF ha impiegato troppo tempo. Riprova.");
    const timer = cachedFile ? undefined : setTimeout(() => controller.abort(), 32_000);
    setFeedback(null);
    setBusy({ key, action });
    try {
      const bytes = cachedFile ? await cachedFile.bytes() : await downloadBill(session.token, supplyId, bill, controller.signal);
      clearTimeout(timer);
      if (!isCurrent()) return;
      if (controller.signal.aborted) throw timeoutError;
      const filename = billPdfFilename(bill);
      if (action === "save") {
        if (await saveBillPdf(filename, bytes, isCurrent) && isCurrent()) {
          setFeedback({ key, error: false, message: "PDF salvato nella cartella scelta." });
        }
        return;
      }

      removePreview(previewDirectory.current);
      const directory = new Directory(Paths.cache, "bill-previews", randomUUID());
      directory.create({ intermediates: true });
      previewDirectory.current = directory;
      const file = new File(directory, filename);
      file.write(bytes);
      setPreview({ bill, key, file });
    } catch (failure) {
      if (isCurrent()) {
        if (action === "open") {
          removePreview(previewDirectory.current);
          previewDirectory.current = null;
        }
        await onError(controller.signal.aborted ? timeoutError : failure, session, message => {
          if (isCurrent()) setFeedback({ key, error: true, message });
        });
      }
    } finally {
      clearTimeout(timer);
      if (isCurrent()) { request.current = null; setBusy(null); }
    }
  }

  return <View style={styles.section}>
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.title}>Bollette emesse</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Aggiorna bollette" disabled={loading} onPress={reload} style={styles.iconButton}>
        <SymbolView name={{ ios: "arrow.clockwise", android: "refresh", web: "refresh" }} size={22} tintColor="#162445" />
      </Pressable>
    </View>
    {loading && <ActivityIndicator accessibilityLabel="Caricamento bollette" />}
    {!!error && <View style={styles.message}>
      <Text accessibilityRole="alert" style={styles.body}>{error}</Text>
      <Pressable accessibilityRole="button" onPress={reload} style={styles.more}><Text style={styles.action}>Riprova</Text></Pressable>
    </View>}
    {bills?.length === 0 && !loading && <Text style={styles.body}>Nessuna bolletta emessa per questa utenza.</Text>}
    {!!bills?.length && <>
      <View style={styles.search}>
        <SymbolView name={{ ios: "magnifyingglass", android: "search", web: "search" }} size={20} tintColor="#465571" />
        <TextInput value={search} style={styles.input} onChangeText={value => { setSearch(value); setLimit(pageSize); }}
          accessibilityLabel="Cerca bollette" placeholder="Cerca per periodo, data o nome" returnKeyType="search" autoCorrect={false} />
        {!!search && <Pressable accessibilityRole="button" accessibilityLabel="Svuota ricerca" onPress={() => { setSearch(""); setLimit(pageSize); }}
          style={styles.iconButton}><SymbolView name={{ ios: "xmark", android: "close", web: "close" }} size={17} tintColor="#465571" /></Pressable>}
      </View>
      {years.length > 1 && <View accessibilityRole="tablist" accessibilityLabel="Anno delle bollette" style={styles.years}>
        {["", ...years].map(value => {
          const selected = value === (years.includes(year) ? year : "");
          return <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected }}
            onPress={() => { setYear(value); setLimit(pageSize); }} style={[styles.chip, selected && styles.selected]}>
            <Text style={styles.action}>{value || "Tutti gli anni"}</Text>
          </Pressable>;
        })}
      </View>}
      <Text accessibilityLiveRegion="polite" style={styles.body}>{matches.length === 1 ? "1 bolletta" : `${matches.length} bollette`}</Text>
      {matches.length === 0 && <Text style={styles.body}>Nessuna corrispondenza. Prova un altro periodo o termine.</Text>}
      {matches.slice(0, limit).map(bill => {
        const key = `${bill.source}:${bill.id}`;
        const title = billTitle(bill);
        const opening = busy?.key === key && busy.action === "open";
        return <View key={key} style={styles.card}>
          <View style={styles.billText}>
            <Text style={styles.billTitle}>{title}</Text>
            {!!bill.date && <Text style={styles.body}>Disponibile dal {formatDate(bill.date)}</Text>}
            {feedback?.key === key && <BillFeedback feedback={feedback} />}
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={`Apri PDF, ${title}`} style={styles.pdf} disabled={!!busy}
            accessibilityState={{ busy: opening }} onPress={() => void handlePdf(bill, "open")}>
            {opening ? <ActivityIndicator /> : <SymbolView name={{ ios: "doc", android: "description", web: "description" }} size={18} tintColor="#162445" />}
            <Text style={styles.action}>Apri PDF</Text>
          </Pressable>
        </View>;
      })}
      {matches.length > limit && <Pressable accessibilityRole="button" onPress={() => setLimit(value => value + pageSize)} style={styles.more}>
        <Text style={styles.action}>Mostra altre bollette</Text>
      </Pressable>}
    </>}
    {preview && <BillPreview uri={preview.file.uri} title={billTitle(preview.bill)} saving={busy?.action === "save"}
      feedback={feedback?.key === preview.key ? feedback : null}
      onSave={() => void handlePdf(preview.bill, "save", preview.file)} onClose={closePreview} />}
  </View>;
}

const styles = StyleSheet.create({
  section: { gap: 12 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  title: { color: "#162445", fontSize: 20, fontWeight: "800", flexShrink: 1 },
  search: { backgroundColor: "white", borderWidth: 1, borderColor: "#a8b6ce", borderRadius: 10, paddingHorizontal: 10, flexDirection: "row", alignItems: "center", gap: 8 },
  input: { flex: 1, minHeight: 48, minWidth: 0, color: "#162445", fontSize: 16 },
  iconButton: { width: 44, height: 44, justifyContent: "center", alignItems: "center" },
  years: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, minHeight: 44, justifyContent: "center", borderWidth: 1, borderColor: "#d4ddec", borderRadius: 22 },
  selected: { backgroundColor: "#e8f0fc", borderColor: "#547cae" },
  message: { backgroundColor: "#fbe6ea", borderRadius: 12, padding: 14, gap: 8 },
  card: { backgroundColor: "white", borderColor: "#d4ddec", borderWidth: 1, borderRadius: 14, padding: 14, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  billText: { flexGrow: 1, flexShrink: 1, flexBasis: 185, gap: 4 },
  billTitle: { color: "#162445", fontSize: 16, fontWeight: "800" },
  body: { color: "#465571", fontSize: 14 },
  pdf: { alignSelf: "center", flexDirection: "row", alignItems: "center", paddingHorizontal: 11, minHeight: 44, gap: 6, backgroundColor: "#e8f0fc", borderRadius: 8 },
  more: { minHeight: 44, justifyContent: "center", alignItems: "center", borderWidth: 1, borderColor: "#d4ddec", borderRadius: 9, backgroundColor: "white" },
  action: { fontWeight: "700", color: "#162445", textAlign: "center" },
  previewShell: { flex: 1, backgroundColor: "white" },
  preview: { flex: 1, minHeight: 0, backgroundColor: "#f4f6fb" },
  previewTop: { borderBottomWidth: 1, borderBottomColor: "#d4ddec", paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10, gap: 7 },
  dragHandle: { alignSelf: "center", width: 36, height: 4, borderRadius: 2, backgroundColor: "#8998b0" },
  previewTitle: { color: "#162445", fontSize: 17, fontWeight: "700", textAlign: "center" },
  previewFooter: { borderTopWidth: 1, borderTopColor: "#d4ddec", paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8 },
  previewControls: { width: "100%", maxWidth: 480, alignSelf: "center", gap: 8 },
  previewActions: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  previewAction: { minHeight: 50, flexGrow: 1, flexDirection: "row", alignItems: "center", justifyContent: "center",
    paddingHorizontal: 12, paddingVertical: 10, gap: 8, borderRadius: 11 },
  previewClose: { flexBasis: 105, borderWidth: 1, borderColor: "#a8b6ce", backgroundColor: "white" },
  previewDownload: { flexBasis: 160, backgroundColor: "#ac1632" },
  previewPressed: { opacity: 0.78 },
  previewActionLabel: { flexShrink: 1, fontSize: 16, fontWeight: "700", color: "#162445", textAlign: "center" },
  previewDownloadLabel: { color: "white" },
  feedbackError: { color: "#9b253c" },
  feedbackSuccess: { color: "#156044" },
  previewMessage: { padding: 18, color: "#9b253c", fontSize: 16 },
});
