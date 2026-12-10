import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator, Alert, AppState, BackHandler, Image, Keyboard, KeyboardAvoidingView, Linking, Platform,
  Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { SymbolView } from "expo-symbols";
import * as SecureStore from "expo-secure-store";
import { randomUUID } from "expo-crypto";
import { ApiError, changePassword, deletePortalAccount, listHistory, listSupplies, logIn, sendReading, type Receipt,
  type ReadingSummary, type Session, type Submit, type Supply } from "./api";
import { dateTime, formatDate, number, parseReading, periodName } from "./reading";
import { HistoryReceipt, HistorySummary, statusLabel } from "./HistorySummary";
import BillDocuments from "./BillDocuments";
import SupportScreen from "./SupportScreen";
import DeleteAccount from "./DeleteAccount";
import { clearBillCache } from "./bill-cache";
import MeterPhotoViewer from "./MeterPhotoViewer";
import ReadingPhotoModal from "./ReadingPhotoModal";
import { ReadingPhotoUnavailable, loadReadingPhoto, persistReadingPhoto, readingPhotoPreview, removeReadingPhoto,
  type SavedPhoto } from "./reading-photos";

const SESSION = "idromardi.autolettura.session.v1";
const PENDING = "idromardi.autolettura.pending.v1";
const keychain = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const meterName = (supply: Supply) => supply.meterSerial ? `Contatore · ${supply.meterSerial}` : "Contatore · matricola non disponibile";
const availabilityLabel = {
  OPEN: "Invio aperto", UPCOMING: "In programma", CLOSED: "Invio chiuso",
  PENDING: "Lettura in verifica", RECORDED: "Lettura già registrata",
};
const tabs = [
  { key: "home", label: "Lettura", icon: { ios: "drop", android: "water_drop" } },
  { key: "history", label: "Dettagli", icon: { ios: "list.bullet.rectangle", android: "receipt_long" } },
  { key: "support", label: "Assistenza", icon: { ios: "bubble.left.and.bubble.right", android: "support_agent" } },
  { key: "account", label: "Profilo", icon: { ios: "person", android: "person" } },
] as const;
const heading = { home: "Autolettura", entry: "Invia autolettura", history: "Dettagli", support: "Assistenza", account: "Profilo" };
type Screen = keyof typeof heading;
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
  return <View style={styles.meter}>
    <SymbolView name={{ ios: "building.2", android: "apartment" }} tintColor={navy} size={25} />
    <View style={styles.meterText}>
      <Text style={styles.cardTitle}>{supply.address || supply.condominio}</Text>
      {!!supply.address && supply.condominio !== supply.address && <Text style={styles.secondary}>{supply.condominio}</Text>}
      <Text style={styles.secondary}>{[supply.scala && "Scala " + supply.scala, supply.interno && "Interno " + supply.interno,
        supply.meterSerial ? "Matricola " + supply.meterSerial : "Matricola non disponibile"].filter(Boolean).join(" · ")}</Text>
    </View>
  </View>;
}

function ReadingSchedule({ supply }: { supply: Supply }) {
  const windows = supply.windows ?? (supply.window ? [{ ...supply.window, availability: supply.availability }] : []);
  return <View style={styles.schedule}>
    <SymbolView name={{ ios: "calendar", android: "calendar_today" }} tintColor={navy} size={22} />
    <View style={styles.meterText}>
      {windows.length === 0 && <Text style={styles.text}>Nessun periodo aperto per questa utenza.</Text>}
      {windows.map(window => <View key={periodName(window)} style={styles.scheduleRow}>
        <Text style={styles.label}>Periodo {periodName(window)} · {availabilityLabel[window.availability]}</Text>
        {window.availability === "UPCOMING" && window.opensAt && <Text style={styles.secondary}>
          Invio dal {dateTime.format(new Date(window.opensAt))}
        </Text>}
        {(window.availability === "OPEN" || window.availability === "UPCOMING") && window.closesAt && <Text style={styles.secondary}>
          Invio entro il {dateTime.format(new Date(window.closesAt))} · ora italiana
        </Text>}
      </View>)}
    </View>
  </View>;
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
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [suppliesError, setSuppliesError] = useState("");
  const [success, setSuccess] = useState<Receipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [supplies, setSupplies] = useState<Supply[] | null>(null);
  const [accountId, setAccountId] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [screen, setScreen] = useState<Screen>("home");
  const [detailTab, setDetailTab] = useState<"readings" | "bills">("readings");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [photoOpen, setPhotoOpen] = useState("");
  const [zoomingPhoto, setZoomingPhoto] = useState(false);
  const [records, setRecords] = useState<Receipt[] | null>(null);
  const [summary, setSummary] = useState<ReadingSummary | undefined>();
  const [selectingSupply, setSelectingSupply] = useState(false);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const active = useRef<Session | null>(null);
  const sending = useRef(false);
  const suppliesLoad = useRef(0);
  const historyLoad = useRef(0);
  const pendingAccount = useRef("");
  const deletingAccount = useRef(false);

  const supply = supplies?.find(candidate => candidate.id === selectedId)
    ?? (supplies?.length === 1 ? supplies[0] : null);
  const retry = pending && pending.accountId === accountId && pending.payload.supplyId === supply?.id ? pending.payload : null;
  const entryPeriod = supply?.window ? periodName(supply.window) : "";
  const cameraKey = supply && entryPeriod ? supply.id + ":" + entryPeriod : "";
  const currentDraft = draft?.accountId === accountId && draft.supplyId === supply?.id && draft.period === entryPeriod ? draft : null;
  const typed = retry ? String(retry.value) : currentDraft?.input ?? "";
  const anotherPending = Boolean(pending && pending.accountId === accountId && !retry);
  const canSend = supply?.availability === "OPEN" && Boolean(supply.context) && !anotherPending;
  const visibleError = error || (screen === "account" ? "" : suppliesError);

  useEffect(() => {
    let activeRead = true;
    readStored<Session>(SESSION).then(storedSession => {
      if (!activeRead) return;
      active.current = storedSession;
      setSession(storedSession);
      if (storedSession) setIdentifier(storedSession.accessIdentifier);
      else clearBillCache();
    }).catch(() => {
      if (activeRead) setError("Impossibile ripristinare la sessione. Accedi di nuovo.");
    }).finally(() => { if (activeRead) setRestoring(false); });
    return () => { activeRead = false; };
  }, []);

  const sessionExpired = useCallback((message: string) => {
    active.current = null;
    clearBillCache();
    pendingAccount.current = "";
    setSession(null); setAccountId(""); setSupplies(null); setSelectedId(""); setScreen("home"); setRecords(null); setSuccess(null);
    setSummary(undefined); setSelectingSupply(false); setPasswordVisible(false);
    setPending(null); setPhotoOpen(""); setHistoryBusy(false); setRefreshing(false);
    setSuppliesError("");
    setError(message);
    return SecureStore.deleteItemAsync(SESSION, keychain);
  }, []);

  const showError = useCallback(async (failure: unknown, current: Session, report: (message: string) => void = setError) => {
    if (active.current !== current) return;
    const message = failure instanceof Error ? failure.message : "Operazione non riuscita. Riprova.";
    if (failure instanceof ApiError && (failure.status === 401 || failure.code === "PASSWORD_CHANGE_REQUIRED")) {
      await sessionExpired(failure.status === 401 ? "Sessione scaduta. Accedi di nuovo per continuare." : message).catch(() => {});
    } else {
      report(message);
    }
  }, [sessionExpired]);

  const refreshSupplies = useCallback(async (current: Session) => {
    const generation = ++suppliesLoad.current;
    const isCurrent = () => active.current === current && generation === suppliesLoad.current;
    setSuppliesError("");
    setRefreshing(true);
    try {
      const result = await listSupplies(current.token, isCurrent);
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
      setSelectedId(previous => result.supplies.some(item => item.id === previous) ? previous
        : pendingSupplyId || (result.supplies.find(item => item.availability === "OPEN") ?? result.supplies[0])?.id || "");
    } catch (failure) { if (isCurrent()) await showError(failure, current, setSuppliesError); }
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
    const isCurrent = () => active.current === current && generation === historyLoad.current;
    setHistoryBusy(true);
    try {
      const page = await listHistory(current.token, supplyId, offset, isCurrent);
      if (!isCurrent()) return;
      setRecords(previous => offset ? [...previous ?? [], ...page.readings] : page.readings);
      if (offset === 0) setSummary(page.summary);
      setNextOffset(page.nextOffset);
    } catch (failure) {
      if (generation === historyLoad.current) await showError(failure, current);
    } finally {
      if (generation === historyLoad.current) setHistoryBusy(false);
    }
  }, [showError]);
  const historySupply = screen === "history" && detailTab === "readings" ? supply?.id : undefined;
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
        setPasswordVisible(false);
        setTemporary(true);
        return;
      }
      await SecureStore.setItemAsync(SESSION, JSON.stringify(result), keychain);
      setTemporary(false); setPassword(""); setPasswordVisible(false); setNewPassword(""); setConfirmPassword("");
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

  async function eraseAccount(password: string) {
    const current = active.current;
    if (!current || deletingAccount.current) return;
    deletingAccount.current = true;
    setBusy(true);
    setError("");
    try {
      const deletedId = await deletePortalAccount(current.token, password);
      const key = PENDING + "." + deletedId;
      const queued = await readStored<Submit>(key).catch(() => undefined);
      removeReadingPhoto(queued?.photo?.reference);
      await SecureStore.deleteItemAsync(key, keychain).catch(() => {});
      removeReadingPhoto(draft?.photo?.reference);
      removeReadingPhoto(pending?.payload.photo?.reference);
      setDraft(null);
      setIdentifier("");
      await sessionExpired("").catch(() => {});
      Alert.alert("Account eliminato", "Il tuo accesso all’app e al portale è stato eliminato.");
    } catch (failure) { await showError(failure, current); }
    finally { deletingAccount.current = false; setBusy(false); }
  }

  const navigate = useCallback((next: Screen) => {
    if (next === screen) return;
    setError(""); setSuccess(null); setRecords(null); setSummary(undefined); setNextOffset(null);
    setDetailTab("readings"); setHistoryBusy(false);
    setSelectingSupply(false); setPhotoOpen(""); setScreen(next);
  }, [screen]);

  useEffect(() => {
    if (screen !== "entry" && !selectingSupply) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!busy) {
        if (selectingSupply) setSelectingSupply(false);
        else navigate("home");
      }
      return true;
    });
    return () => subscription.remove();
  }, [busy, navigate, screen, selectingSupply]);

  function selectSupply(nextId: string) {
    setSelectingSupply(false);
    if (nextId === supply?.id) return;
    setSelectedId(nextId); setRecords(null); setSummary(undefined); setNextOffset(null); setError("");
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
      navigate("history");
      setSuccess(confirmed);
      await refreshSupplies(session);
    } catch (failure) {
      const missingPhoto = failure instanceof ReadingPhotoUnavailable;
      const conflict = failure instanceof ApiError && failure.status === 409;
      const photoRequired = failure instanceof ApiError && failure.code === "PHOTO_REQUIRED";
      const invalidPhoto = failure instanceof ApiError && ["INVALID_PHOTO_DATE", "PHOTO_TOO_LARGE", "INVALID_PHOTO"].includes(failure.code ?? "");
      const needsPhoto = missingPhoto || photoRequired || invalidPhoto;
      if (needsPhoto || conflict) {
        setPending(null);
        if (draft?.photo?.reference !== payload.photo?.reference) removeReadingPhoto(draft?.photo?.reference);
        if (needsPhoto) removeReadingPhoto(payload.photo?.reference);
        setDraft({ accountId, supplyId: payload.supplyId, period: payload.period ?? entryPeriod, input: String(payload.value),
          photo: needsPhoto ? undefined : payload.photo });
        await SecureStore.deleteItemAsync(key, keychain).catch(() => {});
        if (photoRequired && supply?.availability === "OPEN") navigate("entry");
        if (conflict) await refreshSupplies(session);
      }
      await showError(failure, session);
    } finally { sending.current = false; setBusy(false); }
  }

  function confirmReading() {
    if (!supply || sending.current || anotherPending) return;
    if (retry) { void submit(retry); return; }
    if (!supply.context || supply.availability !== "OPEN") return;
    if (!currentDraft?.photo) { setError("Scatta e allega una foto del contatore."); return; }
    const value = parseReading(typed);
    if (value === null) { setError("Inserisci solo le cifre intere dei m³, comprese tra 0 e 4294967295."); return; }
    const payload = { supplyId: supply.id, value, context: supply.context, submissionId: randomUUID(), period: entryPeriod, photo: currentDraft.photo };
    Keyboard.dismiss();
    Alert.alert("Conferma autolettura", `${supply.address || supply.condominio}\n${meterName(supply)}\nPeriodo ${entryPeriod}\n${number.format(value)} m³ · Foto allegata`, [
      { text: "Modifica", style: "cancel" },
      { text: "Conferma invio", onPress: () => void submit(payload) },
    ]);
  }

  if (restoring) return <View style={styles.center}><ActivityIndicator accessibilityLabel="Caricamento sessione" /></View>;
  if (!session) return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.flex}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.login}>
      <Image source={require("../assets/brand.png")} resizeMode="contain" style={styles.logo} accessible accessibilityLabel="Idromardi" />
      <Text accessibilityRole="header" style={styles.title}>{temporary ? "Cambia password" : "Accedi"}</Text>
      <Text style={styles.secondary}>{temporary ? "Scegli una nuova password per accedere." : "Usa le credenziali del portale Idromardi."}</Text>
      {error && <Notice error>{error}</Notice>}
      {!temporary ? <>
        <Text style={styles.label}>Codice di accesso</Text>
        <TextInput accessibilityLabel="Codice di accesso" style={styles.input} value={identifier} onChangeText={setIdentifier}
          placeholder="IDM-XXXX-XXXX-XXXX-XXXX" autoCapitalize="characters" autoCorrect={false} autoComplete="username" editable={!busy} />
        <Text style={styles.label}>Password</Text>
        <View style={styles.passwordBox}>
          <TextInput accessibilityLabel="Password" style={[styles.input, styles.passwordInput]} value={password} onChangeText={setPassword}
            secureTextEntry={!passwordVisible} autoCapitalize="none" autoComplete="current-password" editable={!busy} />
          <Pressable accessibilityRole="button" accessibilityLabel={passwordVisible ? "Nascondi password" : "Mostra password"}
            style={styles.endIcon} onPress={() => setPasswordVisible(value => !value)}>
            <SymbolView name={passwordVisible ? { ios: "eye.slash", android: "visibility_off" } : { ios: "eye", android: "visibility" }}
              tintColor={navy} size={22} />
          </Pressable>
        </View>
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
        : <><Pressable accessibilityRole="link" style={styles.loginLink} onPress={() => void openPortal("/recupera-password")}>
          <Text style={[styles.link, styles.underline]}>Password dimenticata?</Text>
        </Pressable><View style={styles.divider} />
          <Pressable accessibilityRole="link" style={styles.loginLink} onPress={() => void openPortal("/registrati")}>
            <Text style={styles.link}>Registrati</Text>
          </Pressable></>}
      <Pressable accessibilityRole="link" style={styles.loginLink} onPress={() => void openPortal("/privacy")}>
        <Text style={[styles.link, styles.underline]}>Informativa sulla privacy</Text>
      </Pressable>
    </ScrollView>
  </KeyboardAvoidingView>;

  return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.flex}>
    <View style={styles.top}>
      {screen === "entry" && <Pressable accessibilityRole="button" accessibilityLabel="Torna a Lettura" style={styles.back}
        disabled={busy} onPress={() => navigate("home")}>
        <SymbolView name={{ ios: "arrow.left", android: "arrow_back" }} tintColor="white" size={23} />
      </Pressable>}
      {screen === "home" && <View style={styles.brandBadge}>
        <Image source={require("../assets/brand.png")} resizeMode="contain" style={styles.mark} accessible accessibilityLabel="Idromardi" />
      </View>}
      <Text accessibilityRole="header" style={styles.headerTitle}>{heading[screen]}</Text>
    </View>
    {screen !== "support" && <ScrollView key={screen} scrollEnabled={!zoomingPhoto} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      {visibleError && <Notice error>{visibleError}</Notice>}
      {screen === "account" ? <>
        <View style={styles.card}><Text style={styles.cardTitle}>Codice di accesso</Text><Text style={styles.text}>{session.accessIdentifier}</Text></View>
        <Button label="Apri il portale clienti" action={() => void openPortal("/")} />
        <Button label="Informativa sulla privacy" action={() => void openPortal("/privacy")} />
        <Button label="Esci" disabled={busy} action={() => {
          if (draft?.photo?.reference !== pending?.payload.photo?.reference) removeReadingPhoto(draft?.photo?.reference);
          setDraft(null);
          void sessionExpired("").catch(() => setError("Impossibile cancellare la sessione dal dispositivo."));
        }} />
        <DeleteAccount busy={busy} onDelete={value => void eraseAccount(value)} />
      </> : <>
        {refreshing && supplies === null && <View style={styles.meter}>
          <ActivityIndicator />
          <Text style={styles.secondary} accessibilityLiveRegion="polite">Caricamento delle utenze…</Text>
        </View>}
        {supplies?.length === 0 && <Notice>Nessuna utenza attiva associata a questo account.</Notice>}
        {screen === "history" && !supply && !refreshing && supplies === null &&
          <BillDocuments session={session} onError={showError} />}
        {screen === "history" && success && success.supplyId === supply?.id && <View style={styles.success} accessibilityLiveRegion="polite">
          <SymbolView name={{ ios: "checkmark.circle.fill", android: "check_circle" }} tintColor="#166534" size={27} />
          <View style={styles.meterText}>
            <Text style={styles.successTitle}>{success.status === "TO_BE_ACCEPTED" ? "Lettura inviata" : "Invio già ricevuto"}</Text>
            <Text style={styles.text}>{statusLabel[success.status]}{success.hasPhoto ? " · Foto allegata" : ""}</Text>
          </View>
        </View>}
        {screen === "history" && supply && <Pressable accessibilityRole={supplies?.length === 1 ? undefined : "button"}
          accessibilityLabel={`${supply.address || supply.condominio}${supply.interno ? ", interno " + supply.interno : ""}`}
          accessibilityHint={(supplies?.length ?? 0) > 1 ? "Mostra le utenze disponibili" : undefined} accessibilityState={{ expanded: selectingSupply }}
          disabled={supplies?.length === 1} style={[styles.card, styles.selector]} onPress={() => setSelectingSupply(value => !value)}>
          <Meter supply={supply} />
          {(supplies?.length ?? 0) > 1 && <SymbolView name={selectingSupply ? { ios: "chevron.up", android: "expand_less" }
            : { ios: "chevron.down", android: "expand_more" }} tintColor={navy} size={21} />}
        </Pressable>}
        {(screen === "home" || (screen === "history" && selectingSupply)) && <>
          {screen === "home" && !!supplies?.length && <Text accessibilityRole="header" style={styles.title}>
            {supplies.length > 1 ? "Scegli l’utenza" : "La tua utenza"}
          </Text>}
          {supplies?.length === 1 && <View style={[styles.card, styles.selected]}><Meter supply={supplies[0]} /></View>}
          {supplies && supplies.length > 1 && supplies.map(item => {
            const selected = item.id === supply?.id;
            return <Pressable accessibilityRole="radio" accessibilityState={{ selected, checked: selected }} key={item.id} disabled={busy}
              onPress={() => selectSupply(item.id)}
              style={[styles.card, styles.selector, selected && styles.selected]}>
              <Meter supply={item} />
              <SymbolView name={selected ? { ios: "largecircle.fill.circle", android: "radio_button_checked" }
                : { ios: "circle", android: "radio_button_unchecked" }} tintColor={selected ? "#205296" : "#6f7a8d"} size={22} />
            </Pressable>;
          })}
        </>}
        {supply && <>
          {screen === "home" && <>
            <ReadingSchedule supply={supply} />
            {retry && <Notice>Invio da confermare · {number.format(retry.value)} m³</Notice>}
            {anotherPending && <Notice>Seleziona l’utenza con l’invio in sospeso per completarlo.</Notice>}
          </>}
          {screen === "entry" && <>
            <View style={[styles.card, styles.selected]}><Meter supply={supply} /></View>
            <View style={styles.previous}>
              <Text style={styles.label}>Ultima lettura</Text>
              {supply.previous ? <>
                <Text style={styles.previousValue}>{number.format(supply.previous.value)} m³</Text>
                {supply.previous.date && <Text style={styles.secondary}>{formatDate(supply.previous.date)}</Text>}
              </> : <Text style={styles.secondary}>Lettura precedente non disponibile.</Text>}
            </View>
            {(canSend || retry) && <>
            <Text style={styles.cardTitle}>Lettura attuale</Text>
            <View style={styles.readingInput}>
              <TextInput accessibilityLabel="Lettura del contatore in metri cubi" style={styles.numeric} placeholder="Es. 12345"
                keyboardType="number-pad" inputMode="numeric" maxLength={14} value={typed} editable={!busy && !retry}
                onChangeText={input => { setError(""); updateDraft(input, currentDraft?.photo); }} />
              <Text style={styles.unit}>m³</Text>
            </View>
            <Text style={styles.secondary}>Inserisci solo le cifre intere in metri cubi.</Text>
            {retry ? <Notice>{retry.photo ? "Lettura e foto salvate sul dispositivo." : "Lettura salvata sul dispositivo."} Riprova lo stesso invio per ricevere la conferma.</Notice>
              : supply.availability === "OPEN" && <View style={styles.card}>
                <View style={styles.photoHeading}>
                  <Text accessibilityRole="header" style={styles.cardTitle}>Foto del contatore</Text>
                  <Text style={styles.required}>Obbligatoria</Text>
                </View>
                {currentDraft?.photo ? <>
                  <MeterPhotoViewer key={currentDraft.photo.reference} photo={readingPhotoPreview(currentDraft.photo)} onInteractingChange={setZoomingPhoto}
                    style={[styles.photoPreview, { aspectRatio: Math.max(0.7, Math.min(2, currentDraft.photo.width / currentDraft.photo.height)) }]} />
                  <Button label="Ripeti o ruota foto" disabled={busy} action={() => setPhotoOpen(cameraKey)} />
                  <Button label="Rimuovi foto" disabled={busy} action={() => updateDraft(typed)} />
                </> : <>
                  <Text style={styles.secondary}>Inquadra le cifre del contatore e scatta una foto per continuare.</Text>
                  <Button label="Scatta foto" disabled={busy} action={() => { Keyboard.dismiss(); setPhotoOpen(cameraKey); }} />
                </>}
              </View>}
            </>}
            <ReadingSchedule supply={supply} />
          </>}
          {screen === "history" && <>
            <View accessibilityRole="tablist" accessibilityLabel="Dettagli utenza" style={styles.detailTabs}>
              {([{ id: "readings", label: "Letture" }, { id: "bills", label: "Bollette" }] as const).map(item =>
                <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{ selected: detailTab === item.id }}
                  style={[styles.detailTab, detailTab === item.id && styles.detailTabSelected]}
                  onPress={() => { if (detailTab !== item.id) { setError(""); setHistoryBusy(false); setDetailTab(item.id); } }}>
                  <Text style={styles.label}>{item.label}</Text>
                </Pressable>)}
            </View>
            {detailTab === "bills" ? <BillDocuments key={supply.id} session={session} supplyId={supply.id}
              supplyLabel={[supply.address || supply.condominio, supply.interno && `Interno ${supply.interno}`].filter(Boolean).join(" · ")}
              onError={showError} /> : <>
            {historyBusy && <ActivityIndicator accessibilityLabel="Caricamento letture" />}
            {summary && <HistorySummary summary={summary} />}
            {records !== null && <Text accessibilityRole="header" style={styles.cardTitle}>Autoletture inviate</Text>}
            {records?.length === 0 && <Notice>Nessuna autolettura inviata per questa utenza.</Notice>}
            {records?.map((record, index) => <View key={record.id} style={styles.receipt}>
              <HistoryReceipt record={record} />
              {index === 0 && record.status === "REJECTED" && canSend && supply.window?.year === record.period.year &&
                supply.window.month === record.period.month && <Button label="Invia una nuova lettura" action={() => navigate("entry")} />}
            </View>)}
            {nextOffset !== null && <Button label="Carica altre letture" disabled={historyBusy}
              action={() => void loadHistory(session, supply.id, nextOffset)} />}
            </>}
          </>}
        </>}
        {screen !== "entry" && (screen !== "history" || detailTab !== "bills") && <Button label="Aggiorna" disabled={refreshing || historyBusy || busy} action={() => {
          setError("");
          void refreshSupplies(session);
          if (historySupply) void loadHistory(session, historySupply);
        }} />}
      </>}
    </ScrollView>}
    <SupportScreen key={session.token} active={screen === "support"} session={session} onError={showError}
      onPrivacy={() => void openPortal("/privacy")} />
    {(screen === "home" || screen === "entry") && (canSend || retry) && <View style={styles.action}>
      <Button primary label={busy ? "Invio in corso…" : retry ? "Riprova invio" : screen === "home" ? "Invia autolettura" : "Rivedi e conferma"}
        disabled={busy || (!retry && screen === "entry" && (!typed.trim() || !currentDraft?.photo))}
        action={screen === "home" && !retry ? () => navigate("entry") : confirmReading} />
    </View>}
    {screen !== "entry" && <View accessibilityRole="tablist" style={styles.navigation}>
      {tabs.map(({ key, label, icon }) => {
        const selected = screen === key;
        return <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected, disabled: busy }} disabled={busy}
          style={[styles.tab, selected && styles.activeTab]} onPress={() => navigate(key)}>
          <SymbolView name={icon} tintColor={selected ? navy : "#58637a"} size={22} />
          <Text style={[styles.tabLabel, selected && styles.activeTabLabel]}>{label}</Text>
        </Pressable>;
      })}
    </View>}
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
  top: { minHeight: 65, backgroundColor: navy, paddingHorizontal: 18, paddingVertical: 10,
    flexDirection: "row", alignItems: "center", gap: 12 },
  headerTitle: { flexShrink: 1, color: "white", fontSize: 23, fontWeight: "800" },
  brandBadge: { backgroundColor: "white", borderRadius: 7, padding: 5 },
  mark: { width: 88, height: 28 },
  logo: { width: 190, height: 62, marginBottom: 16 },
  back: { minHeight: 44, minWidth: 44, marginLeft: -8, alignItems: "center", justifyContent: "center" },
  login: { width: "100%", maxWidth: 540, alignSelf: "center", padding: 24, gap: 12, flexGrow: 1, justifyContent: "center" },
  content: { width: "100%", maxWidth: 660, alignSelf: "center", padding: 20, gap: 14 },
  title: { fontSize: 32, fontWeight: "800", color: navy },
  cardTitle: { fontSize: 18, fontWeight: "700", color: navy },
  text: { fontSize: 16, color: navy },
  secondary: { fontSize: 15, color: "#465571" },
  label: { fontSize: 15, fontWeight: "700", color: navy },
  card: { gap: 5, padding: 16, backgroundColor: "white", borderRadius: 15, borderWidth: 1, borderColor: "#d4ddec" },
  selector: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  selected: { borderColor: "#547cae", backgroundColor: "#e8f0fc" },
  meter: { flexGrow: 1, flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 12 },
  meterText: { flex: 1, minWidth: 0, gap: 4 },
  schedule: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 12 },
  scheduleRow: { gap: 3, marginBottom: 6 },
  previous: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#d4ddec", gap: 4 },
  previousValue: { color: navy, fontSize: 31, fontWeight: "800", fontVariant: ["tabular-nums"] },
  receipt: { gap: 8 },
  success: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1, borderColor: "#8dc7a1",
    borderRadius: 14, padding: 15, backgroundColor: "#e5f5e9" },
  successTitle: { color: "#14532d", fontWeight: "800", fontSize: 19 },
  photoHeading: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 5, marginBottom: 5 },
  required: { color: "#85162c", fontSize: 13, fontWeight: "700" },
  photoPreview: { width: "100%", borderRadius: 8, marginBottom: 4 },
  detailTabs: { flexDirection: "row", gap: 3, backgroundColor: "#e5ebf5", borderRadius: 12, padding: 4 },
  detailTab: { flex: 1, minHeight: 44, padding: 6, alignItems: "center", justifyContent: "center", borderRadius: 8 },
  detailTabSelected: { backgroundColor: "white" },
  button: { minHeight: 50, alignItems: "center", justifyContent: "center", paddingHorizontal: 16, paddingVertical: 10,
    borderRadius: 11, borderColor: "#a8b6ce", borderWidth: 1, backgroundColor: "white" },
  buttonPrimary: { borderColor: red, backgroundColor: red },
  buttonLabel: { fontSize: 16, fontWeight: "700", color: navy, textAlign: "center" },
  labelPrimary: { color: "white" },
  disabled: { opacity: 0.55 },
  pressed: { opacity: 0.78 },
  notice: { padding: 14, color: "#203e64", backgroundColor: "#e6eff8", borderRadius: 10, fontSize: 16 },
  error: { color: "#85162c", backgroundColor: "#fbe6ea" },
  passwordBox: { justifyContent: "center" },
  passwordInput: { paddingRight: 55 },
  endIcon: { position: "absolute", right: 3, minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" },
  loginLink: { minHeight: 46, justifyContent: "center", alignItems: "center" },
  link: { fontWeight: "700", fontSize: 16, color: navy },
  underline: { textDecorationLine: "underline" },
  divider: { height: 1, backgroundColor: "#d4ddec" },
  input: { minHeight: 52, backgroundColor: "white", borderRadius: 10, borderColor: "#8193b6", borderWidth: 1,
    paddingHorizontal: 14, paddingVertical: 9, fontSize: 17, color: navy },
  readingInput: { flexDirection: "row", alignItems: "center", backgroundColor: "white", borderRadius: 11,
    minHeight: 76, borderColor: navy, borderWidth: 1.5 },
  numeric: { flex: 1, minWidth: 0, minHeight: 68, paddingHorizontal: 14, color: navy, fontSize: 35, fontWeight: "800", fontVariant: ["tabular-nums"] },
  unit: { borderLeftWidth: 1, borderColor: "#d4ddec", paddingHorizontal: 16, paddingVertical: 8, color: navy, fontSize: 22 },
  action: { width: "100%", maxWidth: 660, alignSelf: "center", paddingHorizontal: 20, paddingVertical: 10, backgroundColor: "#f5f7fb" },
  navigation: { flexDirection: "row", borderTopWidth: 1, borderColor: "#d4ddec", padding: 5, gap: 6, backgroundColor: "white" },
  tab: { flex: 1, minHeight: 55, justifyContent: "center", alignItems: "center", gap: 4, padding: 5,
    borderBottomWidth: 3, borderBottomColor: "transparent" },
  activeTab: { backgroundColor: "#f2f6fc", borderBottomColor: navy },
  tabLabel: { color: "#445471", fontSize: 13, textAlign: "center", fontWeight: "600" },
  activeTabLabel: { color: navy, fontWeight: "800" },
});
