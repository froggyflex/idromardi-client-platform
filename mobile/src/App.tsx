import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator, Alert, AppState, Image, Keyboard, KeyboardAvoidingView, Linking, Platform,
  Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import * as SecureStore from "expo-secure-store";
import { randomUUID } from "expo-crypto";
import { ApiError, changePassword, listHistory, listSupplies, logIn, sendReading, type Period, type Receipt,
  type Session, type Submit, type Supply } from "./api";
import { parseReading } from "./reading";
import ReadingPhotoModal from "./ReadingPhotoModal";
import { ReadingPhotoUnavailable, loadReadingPhoto, persistReadingPhoto, readingPhotoPreview, removeReadingPhoto,
  type SavedPhoto } from "./reading-photos";

const SESSION = "idromardi.autolettura.session.v1";
const PENDING = "idromardi.autolettura.pending.v1";
const keychain = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const number = new Intl.NumberFormat("it-IT");
const dateTime = new Intl.DateTimeFormat("it-IT", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Rome" });
const formatDate = (value: string) => value.split("-").reverse().join("/");
const periodName = (period: Period) => `${String(period.month).padStart(2, "0")}/${period.year}`;
const meterName = (supply: Supply) => supply.meterSerial ? `Contatore · ${supply.meterSerial}` : "Contatore · matricola non disponibile";
const statusLabel = { TO_BE_ACCEPTED: "In attesa di verifica", ACCEPTED: "Accettata", REJECTED: "Respinta" };
const availabilityLabel = {
  OPEN: "Invio aperto", UPCOMING: "In programma", CLOSED: "Invio chiuso",
  PENDING: "Lettura in verifica", RECORDED: "Lettura già registrata",
};
type Screen = "home" | "entry" | "history" | "account";
type Pending = { accountId: string; payload: Submit };
type Draft = { accountId: string; supplyId: string; period: string; input: string; photo?: SavedPhoto };

function Button({ label, action, primary = false, disabled = false }: {
  label: string; action: () => void; primary?: boolean; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={action}
    style={({ pressed }) => [styles.button, primary && styles.buttonPrimary, disabled && styles.disabled, pressed && styles.pressed]}>
    <Text style={[styles.buttonLabel, primary && styles.labelPrimary]}>{label}</Text>
  </Pressable>;
}

function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <Text accessibilityRole={error ? "alert" : "text"} accessibilityLiveRegion={error ? "assertive" : "polite"}
    style={[styles.notice, error && styles.error]}>{children}</Text>;
}

function Meter({ supply }: { supply: Supply }) {
  return <>
    <Text style={styles.cardTitle}>{supply.address || supply.condominio}</Text>
    {!!supply.address && supply.condominio !== supply.address && <Text style={styles.secondary}>{supply.condominio}</Text>}
    <Text style={styles.secondary}>{[supply.scala && "Scala " + supply.scala, supply.interno && "Interno " + supply.interno].filter(Boolean).join(" · ") || "Scala e interno non indicati"}</Text>
    <Text style={styles.text}>{meterName(supply)}</Text>
  </>;
}

function ReadingContext({ supply }: { supply: Supply }) {
  const windows = supply.windows ?? (supply.window ? [{ ...supply.window, availability: supply.availability }] : []);
  return <>
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.cardTitle}>Periodi di invio</Text>
      {windows.length === 0 && <Text style={styles.secondary}>Nessun periodo di invio programmato.</Text>}
      {windows.map(window => (
        <View key={periodName(window)} style={[styles.window, window.availability === "OPEN" && styles.windowOpen]}>
          <Text style={styles.label}>{periodName(window)} · {availabilityLabel[window.availability]}</Text>
          <Text style={styles.secondary}>Dal {dateTime.format(new Date(window.opensAt))}</Text>
          <Text style={styles.secondary}>Al {dateTime.format(new Date(window.closesAt))} · ora italiana</Text>
        </View>
      ))}
    </View>
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Ultima lettura ufficiale</Text>
      <Text style={styles.text}>{supply.previous ? `${number.format(supply.previous.value)} m³ · ${supply.previous.date
        ? formatDate(supply.previous.date) : "data non disponibile"}` : "Lettura precedente non disponibile"}</Text>
    </View>
  </>;
}

async function readStored<T>(key: string): Promise<T | null> {
  const stored = await SecureStore.getItemAsync(key, keychain);
  return stored ? JSON.parse(stored) as T : null;
}

function Workspace() {
  const [restoring, setRestoring] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [temporary, setTemporary] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [supplies, setSupplies] = useState<Supply[] | null>(null);
  const [accountId, setAccountId] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [screen, setScreen] = useState<Screen>("home");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [photoOpen, setPhotoOpen] = useState("");
  const [records, setRecords] = useState<Receipt[] | null>(null);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const active = useRef<Session | null>(null);
  const sending = useRef(false);
  const suppliesLoad = useRef(0);
  const historyLoad = useRef(0);
  const pendingAccount = useRef("");

  const supply = supplies?.find(candidate => candidate.id === selectedId)
    ?? (supplies?.length === 1 ? supplies[0] : null);
  const retry = pending && pending.accountId === accountId && pending.payload.supplyId === supply?.id ? pending.payload : null;
  const entryPeriod = supply?.window ? periodName(supply.window) : "";
  const cameraKey = supply && entryPeriod ? supply.id + ":" + entryPeriod : "";
  const currentDraft = draft?.accountId === accountId && draft.supplyId === supply?.id && draft.period === entryPeriod ? draft : null;
  const typed = retry ? String(retry.value) : currentDraft?.input ?? "";
  const anotherPending = Boolean(pending && pending.accountId === accountId && !retry);

  useEffect(() => {
    let activeRead = true;
    readStored<Session>(SESSION).then(storedSession => {
      if (!activeRead) return;
      active.current = storedSession;
      setSession(storedSession);
      if (storedSession) setIdentifier(storedSession.accessIdentifier);
    }).catch(() => {
      if (activeRead) setError("Impossibile ripristinare la sessione. Accedi di nuovo.");
    }).finally(() => { if (activeRead) setRestoring(false); });
    return () => { activeRead = false; };
  }, []);

  const sessionExpired = useCallback((message: string) => {
    active.current = null;
    pendingAccount.current = "";
    setSession(null); setAccountId(""); setSupplies(null); setSelectedId(""); setScreen("home"); setRecords(null); setSuccess("");
    setPending(null); setPhotoOpen(""); setHistoryBusy(false); setRefreshing(false);
    setError(message);
    return SecureStore.deleteItemAsync(SESSION, keychain);
  }, []);

  const showError = useCallback(async (failure: unknown, current: Session) => {
    if (active.current !== current) return;
    const message = failure instanceof Error ? failure.message : "Operazione non riuscita. Riprova.";
    if (failure instanceof ApiError && (failure.status === 401 || failure.code === "PASSWORD_CHANGE_REQUIRED")) {
      await sessionExpired(failure.status === 401 ? "Sessione scaduta. Accedi di nuovo per continuare." : message).catch(() => {});
    } else {
      setError(message);
    }
  }, [sessionExpired]);

  const refreshSupplies = useCallback(async (current: Session) => {
    const generation = ++suppliesLoad.current;
    const isCurrent = () => active.current === current && generation === suppliesLoad.current;
    setRefreshing(true);
    try {
      const result = await listSupplies(current.token);
      if (!isCurrent()) return;
      let pendingSupplyId = "";
      if (pendingAccount.current !== result.accountId) {
        const key = PENDING + "." + result.accountId;
        const queued = await readStored<Submit>(key);
        if (!isCurrent()) return;
        if (queued && result.supplies.some(item => item.id === queued.supplyId)) {
          pendingSupplyId = queued.supplyId;
          setPending({ accountId: result.accountId, payload: queued });
        } else if (queued) {
          await SecureStore.deleteItemAsync(key, keychain);
          removeReadingPhoto(queued.photo?.reference);
          if (!isCurrent()) return;
        }
        pendingAccount.current = result.accountId;
      }
      setAccountId(result.accountId);
      setSupplies(result.supplies);
      setSelectedId(previous => result.supplies.some(item => item.id === previous) ? previous : pendingSupplyId);
    } catch (failure) { if (isCurrent()) await showError(failure, current); }
    finally { if (isCurrent()) setRefreshing(false); }
  }, [showError]);

  useEffect(() => {
    if (!session) return;
    void refreshSupplies(session);
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active" && !sending.current) void refreshSupplies(session);
    });
    return () => subscription.remove();
  }, [session, refreshSupplies]);

  const loadHistory = useCallback(async (current: Session, supplyId: string, offset = 0) => {
    const generation = ++historyLoad.current;
    setHistoryBusy(true);
    try {
      const page = await listHistory(current.token, supplyId, offset);
      if (active.current !== current || generation !== historyLoad.current) return;
      setRecords(previous => offset ? [...previous ?? [], ...page.readings] : page.readings);
      setNextOffset(page.nextOffset);
    } catch (failure) {
      if (generation === historyLoad.current) await showError(failure, current);
    } finally {
      if (generation === historyLoad.current) setHistoryBusy(false);
    }
  }, [showError]);
  const historySupply = screen === "history" ? supply?.id : undefined;
  useEffect(() => {
    if (session && historySupply) void loadHistory(session, historySupply);
    return () => { historyLoad.current++; };
  }, [session, historySupply, loadHistory]);

  async function authenticate() {
    if (busy) return;
    setError("");
    if (temporary && (newPassword.length < 8 || newPassword !== confirmPassword)) {
      setError("Usa almeno 8 caratteri e ripeti la stessa nuova password.");
      return;
    }
    setBusy(true);
    try {
      const result = temporary ? await changePassword(identifier, password, newPassword) : await logIn(identifier, password);
      setIdentifier(result.accessIdentifier);
      if (result.mustChangePassword) {
        setTemporary(true);
        return;
      }
      await SecureStore.setItemAsync(SESSION, JSON.stringify(result), keychain);
      setTemporary(false); setPassword(""); setNewPassword(""); setConfirmPassword("");
      setRefreshing(false);
      active.current = result; setSession(result);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Accesso non riuscito."); }
    finally { setBusy(false); }
  }

  async function openPortal(path: string) {
    const portal = process.env.EXPO_PUBLIC_PORTAL_WEB_URL?.replace(/\/+$/, "");
    if (!portal?.startsWith("https://")) { setError("Indirizzo del portale da configurare."); return; }
    try { await Linking.openURL(portal + path); }
    catch { setError("Impossibile aprire il sito del portale."); }
  }

  function navigate(next: Screen) {
    setError(""); setSuccess(""); setRecords(null); setNextOffset(null); setPhotoOpen(""); setScreen(next);
  }

  function updateDraft(input: string, photo?: SavedPhoto) {
    if (!supply || !entryPeriod) return;
    const previous = draft?.photo?.reference;
    if (previous !== photo?.reference && previous !== pending?.payload.photo?.reference) removeReadingPhoto(previous);
    setDraft({ accountId, supplyId: supply.id, period: entryPeriod, input, photo });
  }

  async function submit(payload: Submit) {
    if (!session || !accountId || sending.current) return;
    sending.current = true;
    setBusy(true); setError("");
    const attempt = { accountId, payload };
    const key = PENDING + "." + accountId;
    try {
      await SecureStore.setItemAsync(key, JSON.stringify(payload), keychain);
      setPending(attempt);
      const photo = payload.photo ? await loadReadingPhoto(payload.photo) : undefined;
      const confirmed = await sendReading(session.token, payload, photo);
      setPending(null); setDraft(null);
      await SecureStore.deleteItemAsync(key, keychain).then(() => removeReadingPhoto(payload.photo?.reference)).catch(() => {});
      if (draft?.photo?.reference !== payload.photo?.reference) removeReadingPhoto(draft?.photo?.reference);
      navigate("home");
      setSuccess(confirmed.status === "TO_BE_ACCEPTED" ? (confirmed.hasPhoto ? "Lettura e foto inviate, in attesa di verifica."
        : "Lettura inviata, in attesa di verifica.")
        : `Invio già ricevuto · ${statusLabel[confirmed.status]}.`);
      await refreshSupplies(session);
    } catch (failure) {
      const missingPhoto = failure instanceof ReadingPhotoUnavailable;
      const conflict = failure instanceof ApiError && failure.status === 409;
      const invalidPhoto = payload.photo && failure instanceof ApiError && ["INVALID_PHOTO_DATE", "PHOTO_TOO_LARGE", "INVALID_PHOTO"].includes(failure.code ?? "");
      if (missingPhoto || conflict || invalidPhoto) {
        setPending(null);
        if (draft?.photo?.reference !== payload.photo?.reference) removeReadingPhoto(draft?.photo?.reference);
        if (missingPhoto) removeReadingPhoto(payload.photo?.reference);
        setDraft({ accountId, supplyId: payload.supplyId, period: payload.period ?? entryPeriod, input: String(payload.value),
          photo: missingPhoto ? undefined : payload.photo });
        await SecureStore.deleteItemAsync(key, keychain).catch(() => {});
        if (conflict) await refreshSupplies(session);
      }
      await showError(failure, session);
    } finally { sending.current = false; setBusy(false); }
  }

  function confirmReading() {
    if (!supply || sending.current || anotherPending) return;
    if (retry) { void submit(retry); return; }
    if (!supply.context || supply.availability !== "OPEN") return;
    const value = parseReading(typed);
    if (value === null) { setError("Inserisci solo le cifre intere dei m³, comprese tra 0 e 4294967295."); return; }
    const payload = { supplyId: supply.id, value, context: supply.context, submissionId: randomUUID(), period: entryPeriod, photo: currentDraft?.photo };
    Keyboard.dismiss();
    Alert.alert("Conferma autolettura", `${supply.address || supply.condominio}\n${meterName(supply)}\nPeriodo ${entryPeriod}\n${number.format(value)} m³${payload.photo ? " · Foto allegata" : ""}`, [
      { text: "Modifica", style: "cancel" },
      { text: "Conferma invio", onPress: () => void submit(payload) },
    ]);
  }

  if (restoring) return <View style={styles.center}><ActivityIndicator accessibilityLabel="Caricamento sessione" /></View>;
  if (!session) return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.flex}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.login}>
      <Image source={require("../assets/brand.png")} resizeMode="contain" style={styles.logo} accessible accessibilityLabel="Idromardi" />
      <Text accessibilityRole="header" style={styles.title}>{temporary ? "Cambia password" : "Autolettura"}</Text>
      <Text style={styles.secondary}>{temporary ? "Scegli una nuova password per accedere." : "Accedi con le credenziali del portale clienti."}</Text>
      {error && <Notice error>{error}</Notice>}
      {!temporary ? <>
        <Text style={styles.label}>Numero utenza</Text>
        <TextInput accessibilityLabel="Numero utenza" style={styles.input} value={identifier} onChangeText={setIdentifier}
          autoCapitalize="none" autoCorrect={false} autoComplete="username" editable={!busy} />
        <Text style={styles.label}>Password</Text>
        <TextInput accessibilityLabel="Password" style={styles.input} value={password} onChangeText={setPassword}
          secureTextEntry autoCapitalize="none" autoComplete="current-password" editable={!busy} />
      </> : <>
        <Text style={styles.label}>Nuova password</Text>
        <TextInput accessibilityLabel="Nuova password" style={styles.input} value={newPassword} onChangeText={setNewPassword}
          secureTextEntry autoCapitalize="none" autoComplete="new-password" editable={!busy} />
        <Text style={styles.label}>Ripeti nuova password</Text>
        <TextInput accessibilityLabel="Ripeti nuova password" style={styles.input} value={confirmPassword} onChangeText={setConfirmPassword}
          secureTextEntry autoCapitalize="none" autoComplete="new-password" editable={!busy} />
      </>}
      <Button label={busy ? "Attendi…" : temporary ? "Salva e accedi" : "Accedi"} primary
        disabled={busy || !identifier.trim() || !password} action={() => void authenticate()} />
      {temporary
        ? <Button label="Torna all’accesso" disabled={busy} action={() => { setTemporary(false); setPassword(""); setNewPassword(""); setConfirmPassword(""); setError(""); }} />
        : <><Button label="Recupera la password" action={() => void openPortal("/?recupera=1")} />
          <Button label="Registrati sul portale" action={() => void openPortal("/registrati")} /></>}
    </ScrollView>
  </KeyboardAvoidingView>;

  return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.flex}>
    <View style={styles.top}><Image source={require("../assets/brand.png")} resizeMode="contain" style={styles.mark} accessible accessibilityLabel="Idromardi" /></View>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={styles.title}>{({ home: "Autolettura", entry: "Inserisci lettura", history: "Storico", account: "Account" })[screen]}</Text>
      {error && <Notice error>{error}</Notice>}
      {success && <Notice>{success}</Notice>}
      {screen === "account" ? <>
        <View style={styles.card}><Text style={styles.cardTitle}>Numero utenza di accesso</Text><Text style={styles.text}>{session.accessIdentifier}</Text></View>
        <Button label="Apri il portale clienti" action={() => void openPortal("/")} />
        <Button label="Esci" disabled={busy} action={() => {
          if (draft?.photo?.reference !== pending?.payload.photo?.reference) removeReadingPhoto(draft?.photo?.reference);
          setDraft(null);
          void sessionExpired("").catch(() => setError("Impossibile cancellare la sessione dal dispositivo."));
        }} />
      </> : <>
        {refreshing && supplies === null && <ActivityIndicator accessibilityLabel="Caricamento utenze" />}
        {supplies?.length === 0 && <Notice>Nessuna utenza attiva associata a questo account.</Notice>}
        {screen !== "entry" && <>
          {supplies && supplies.length > 1 && <Text accessibilityRole="header" style={styles.cardTitle}>Scegli l’utenza</Text>}
          {supplies && supplies.length > 1 && supplies.map(item => {
            const selected = item.id === supply?.id;
            return <Pressable accessibilityRole="radio" accessibilityState={{ selected, checked: selected }} key={item.id} disabled={busy}
              onPress={() => { setSelectedId(item.id); setRecords(null); setNextOffset(null); setError(""); }}
              style={[styles.card, selected && styles.selected]}>
              <Meter supply={item} />
              <Text style={styles.secondary}>{item.window ? `${periodName(item.window)} · ${availabilityLabel[item.availability]}`
                : "Nessun periodo di invio programmato"}</Text>
            </Pressable>;
          })}
        </>}
        {supply && <>
          {(screen === "entry" || supplies?.length === 1) && <View style={[styles.card, styles.selected]}>
            <Text style={styles.label}>Utenza selezionata</Text>
            <Meter supply={supply} />
          </View>}
          {screen !== "history" && <>
            <ReadingContext supply={supply} />
            {screen === "home" && retry && <Notice>Invio da confermare · {number.format(retry.value)} m³</Notice>}
            {anotherPending && <Notice>Seleziona l’utenza con l’invio in sospeso per completarlo.</Notice>}
          </>}
          {screen === "entry" && <>
            <Text style={styles.label}>Lettura del contatore in m³</Text>
            <Text style={styles.secondary}>Inserisci solo le cifre intere prima della virgola. Il campo accetta anche zero.</Text>
            <View style={styles.readingInput}>
              <TextInput accessibilityLabel="Lettura del contatore in metri cubi" style={[styles.input, styles.numeric]} placeholder="Es. 12345"
                keyboardType="number-pad" inputMode="numeric" maxLength={14} value={typed} editable={!busy && !retry}
                onChangeText={input => { setError(""); updateDraft(input, currentDraft?.photo); }} />
              <Text style={styles.cardTitle}>m³</Text>
            </View>
            {retry ? <Notice>{retry.photo ? "Lettura e foto salvate sul dispositivo." : "Lettura salvata sul dispositivo."} Riprova lo stesso invio per ricevere la conferma.</Notice>
              : supply.availability === "OPEN" && <View style={styles.card}>
                <Text accessibilityRole="header" style={styles.cardTitle}>Foto del contatore</Text>
                {currentDraft?.photo ? <>
                  <Image accessibilityLabel="Foto del contatore allegata" source={{ uri: readingPhotoPreview(currentDraft.photo).uri }}
                    resizeMode="contain" style={styles.photoPreview} />
                  <Button label="Controlla o ripeti foto" disabled={busy} action={() => setPhotoOpen(cameraKey)} />
                  <Button label="Rimuovi foto" disabled={busy} action={() => updateDraft(typed)} />
                </> : <>
                  <Text style={styles.secondary}>Facoltativa. Inquadra le cifre del contatore.</Text>
                  <Button label="Scatta foto" disabled={busy} action={() => { Keyboard.dismiss(); setPhotoOpen(cameraKey); }} />
                </>}
              </View>}
          </>}
          {screen === "history" && <>
            {historyBusy && <ActivityIndicator accessibilityLabel="Caricamento dello storico" />}
            {records?.length === 0 && <Notice>Nessuna autolettura inviata per questa utenza.</Notice>}
            {records?.map(record => <View key={record.id} style={styles.card}>
              <Text style={styles.cardTitle}>{number.format(record.value)} m³</Text>
              <Text style={styles.text}>{statusLabel[record.status]}</Text>
              <Text style={styles.secondary}>Periodo {periodName(record.period)} · Inviata {dateTime.format(new Date(record.submittedAt))}</Text>
              {record.hasPhoto && <Text style={styles.secondary}>Foto allegata</Text>}
              {record.reason && <Text style={styles.text}>{record.reason}</Text>}
              {record.status === "REJECTED" && supply.availability === "OPEN" && supply.window?.year === record.period.year &&
                supply.window.month === record.period.month && !anotherPending && <Button label="Invia una nuova lettura" action={() => navigate("entry")} />}
            </View>)}
            {nextOffset !== null && <Button label="Carica altre letture" disabled={historyBusy}
              action={() => void loadHistory(session, supply.id, nextOffset)} />}
          </>}
        </>}
        {screen !== "entry" && <Button label="Aggiorna" disabled={refreshing || historyBusy || busy} action={() => {
          setError("");
          void refreshSupplies(session);
          if (historySupply) void loadHistory(session, historySupply);
        }} />}
      </>}
    </ScrollView>
    {(screen === "home" || screen === "entry") && <View style={styles.action}>
      <Button primary label={busy ? "Invio in corso…" : retry ? "Riprova invio" : screen === "home" ? "Invia autolettura" : "Controlla e invia"}
        disabled={!supply || busy || anotherPending || (!retry && (supply.availability !== "OPEN" || (screen === "entry" && !typed.trim())))}
        action={screen === "home" && !retry ? () => navigate("entry") : confirmReading} />
    </View>}
    <View accessibilityRole="tablist" style={styles.navigation}>
      {([["home", "Lettura"], ["history", "Storico"], ["account", "Account"]] as const).map(([tab, label]) => {
        const selected = screen === tab || (screen === "entry" && tab === "home");
        return <Pressable key={tab} accessibilityRole="tab" accessibilityState={{ selected, disabled: busy }} disabled={busy}
          style={[styles.tab, selected && styles.activeTab]} onPress={() => navigate(tab)}>
          <Text style={[styles.tabLabel, selected && styles.activeTabLabel]}>{label}</Text>
        </Pressable>;
      })}
    </View>
    {photoOpen && photoOpen === cameraKey && supply?.availability === "OPEN" && <ReadingPhotoModal key={cameraKey} initialPhoto={currentDraft?.photo} onClose={() => setPhotoOpen("")}
      onAttach={async (photo, capturedAt) => {
        const saved = await persistReadingPhoto(photo, capturedAt);
        updateDraft(typed, saved);
        setPhotoOpen("");
      }} />}
  </KeyboardAvoidingView>;
}

export default function App() {
  return <SafeAreaProvider><SafeAreaView style={styles.shell}><StatusBar style="dark" /><Workspace /></SafeAreaView></SafeAreaProvider>;
}

const navy = "#162445";
const red = "#ac1632";
const styles = StyleSheet.create({
  flex: { flex: 1 },
  shell: { flex: 1, backgroundColor: "#f5f7fb" },
  center: { flex: 1, justifyContent: "center", alignItems: "center" },
  top: { backgroundColor: "white", paddingHorizontal: 20, paddingVertical: 10, borderBottomWidth: 1, borderColor: "#dae0eb" },
  mark: { width: 108, height: 35 },
  logo: { width: 164, height: 54, marginBottom: 12 },
  login: { width: "100%", maxWidth: 540, alignSelf: "center", padding: 24, gap: 12, flexGrow: 1, justifyContent: "center" },
  content: { width: "100%", maxWidth: 660, alignSelf: "center", padding: 20, gap: 14 },
  title: { fontSize: 32, fontWeight: "800", color: navy },
  cardTitle: { fontSize: 18, fontWeight: "700", color: navy },
  text: { fontSize: 16, color: navy },
  secondary: { fontSize: 15, color: "#465571" },
  label: { fontSize: 15, fontWeight: "700", color: navy },
  card: { gap: 5, padding: 16, backgroundColor: "white", borderRadius: 15, borderWidth: 1, borderColor: "#d4ddec" },
  selected: { borderColor: "#41557d", backgroundColor: "#edf2fa" },
  window: { marginTop: 6, padding: 12, gap: 4, borderRadius: 9, backgroundColor: "#f1f4f9" },
  windowOpen: { backgroundColor: "#e5f4ed" },
  photoPreview: { width: "100%", height: 140, borderRadius: 8, backgroundColor: "#162445" },
  button: { minHeight: 50, alignItems: "center", justifyContent: "center", paddingHorizontal: 16, paddingVertical: 10,
    borderRadius: 11, borderColor: "#a8b6ce", borderWidth: 1, backgroundColor: "white" },
  buttonPrimary: { borderColor: red, backgroundColor: red },
  buttonLabel: { fontSize: 16, fontWeight: "700", color: navy, textAlign: "center" },
  labelPrimary: { color: "white" },
  disabled: { opacity: 0.55 },
  pressed: { opacity: 0.78 },
  notice: { padding: 14, color: "#203e64", backgroundColor: "#e6eff8", borderRadius: 10, fontSize: 16 },
  error: { color: "#85162c", backgroundColor: "#fbe6ea" },
  input: { minHeight: 52, backgroundColor: "white", borderRadius: 10, borderColor: "#8193b6", borderWidth: 1,
    paddingHorizontal: 14, paddingVertical: 9, fontSize: 17, color: navy },
  readingInput: { flexDirection: "row", alignItems: "center", gap: 12 },
  numeric: { flex: 1, minHeight: 64, fontSize: 29, fontWeight: "700", fontVariant: ["tabular-nums"] },
  action: { paddingHorizontal: 20, paddingVertical: 8, backgroundColor: "white" },
  navigation: { flexDirection: "row", borderTopWidth: 1, borderColor: "#d4ddec", padding: 5, gap: 6, backgroundColor: "white" },
  tab: { flex: 1, minHeight: 48, justifyContent: "center", padding: 7, borderRadius: 9 },
  activeTab: { backgroundColor: "#e8eef8" },
  tabLabel: { color: "#445471", fontSize: 15, textAlign: "center", fontWeight: "600" },
  activeTabLabel: { color: navy, fontWeight: "800" },
});
