import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { randomUUID } from "expo-crypto";
import { support, type NewSupportRequest, type Session, type SupportCategory, type SupportLink, type SupportThread } from "./api";
import { mergeSupportThread, prependSupportMessages } from "./support-thread";
import { SupportButton, supportCategories, supportDate, supportStatuses, ui, type SupportErrorHandler } from "./support-ui";

type Screen = { kind: "list" | "new" } | { kind: "thread"; id: string };
const emptyDraft: NewSupportRequest = { subject: "", body: "", category: "BILLING", utenzaId: null };
const supplyLabel = (link: SupportLink) => [
  link.building, link.scala && `Scala ${link.scala}`, link.interno && `Interno ${link.interno}`, `Utenza ${link.number}`,
].filter(Boolean).join(" · ");

export default function SupportRequests({ active, session, onError }: {
  active: boolean; session: Session; onError: SupportErrorHandler;
}) {
  const [screen, setScreen] = useState<Screen>({ kind: "list" });
  const [page, setPage] = useState(1);
  const [list, setList] = useState<Awaited<ReturnType<typeof support.list>> | null>(null);
  const [thread, setThread] = useState<SupportThread | null>(null);
  const [links, setLinks] = useState<SupportLink[]>([]);
  const [linksError, setLinksError] = useState("");
  const [draft, setDraft] = useState(emptyDraft);
  const [showLinks, setShowLinks] = useState(false);
  const [reply, setReply] = useState("");
  const [failure, setFailure] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const requestId = screen.kind === "thread" ? screen.id : "";
  const mutation = useRef<AbortController | null>(null);
  const createAttempt = useRef<{ key: string; id: string } | null>(null);
  const replyAttempt = useRef<{ requestId: string; body: string; id: string } | null>(null);
  const readThrough = useRef(new Map<string, string>());
  const transcript = useRef<ScrollView>(null);
  const scrollToLatest = useRef(false);
  const lastOperatorMessage = thread?.request.id === requestId
    ? thread.messages.findLast(message => message.sender === "OPERATOR")?.id
    : undefined;

  useEffect(() => () => mutation.current?.abort(), []);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    async function load() {
      try {
        if (screen.kind === "new") {
          setLinksError("");
          const result = await support.identity(session.token, signal);
          if (!signal.aborted) setLinks(result.links);
        } else if (requestId) {
          const result = await support.thread(session.token, requestId, signal);
          if (!signal.aborted) setThread(current => mergeSupportThread(current, result));
        } else {
          const result = await support.list(session.token, page, signal);
          if (!signal.aborted) setList(result);
        }
      } catch (error) {
        if (!signal.aborted) void onError(error, session, screen.kind === "new" ? setLinksError : setFailure);
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [active, onError, page, refresh, requestId, screen.kind, session]);

  useEffect(() => {
    if (!active || !lastOperatorMessage || readThrough.current.get(requestId) === lastOperatorMessage) return;
    const controller = new AbortController();
    void support.markRead(session.token, requestId, lastOperatorMessage, controller.signal).then(() => {
      if (!controller.signal.aborted) readThrough.current.set(requestId, lastOperatorMessage);
    }).catch(error => {
      if (!controller.signal.aborted) void onError(error, session, () => {});
    });
    return () => controller.abort();
  }, [active, lastOperatorMessage, onError, refresh, requestId, session]);

  useEffect(() => {
    if (!active || screen.kind === "list") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!mutation.current) {
        Keyboard.dismiss();
        setFailure("");
        setScreen({ kind: "list" });
      }
      return true;
    });
    return () => subscription.remove();
  }, [active, screen.kind]);

  function show(next: Screen) {
    Keyboard.dismiss();
    setFailure("");
    setScreen(next);
  }

  function openThread(id: string) {
    setThread(null);
    setReply(replyAttempt.current?.requestId === id ? replyAttempt.current.body : "");
    scrollToLatest.current = true;
    show({ kind: "thread", id });
  }

  function reload() {
    setFailure("");
    setRefresh(value => value + 1);
  }

  async function submit(action: (signal: AbortSignal) => Promise<void>) {
    if (mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setFailure("");
    try { await action(controller.signal); }
    catch (error) { if (!controller.signal.aborted) await onError(error, session, setFailure); }
    finally {
      mutation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function createRequest() {
    const payload = { ...draft, subject: draft.subject.trim(), body: draft.body.trim() };
    if (!payload.subject || !payload.body) return;
    void submit(async signal => {
      const key = JSON.stringify(payload);
      if (createAttempt.current?.key !== key) createAttempt.current = { key, id: randomUUID() };
      const result = await support.create(session.token, { ...payload, id: createAttempt.current.id }, signal);
      if (signal.aborted) return;
      createAttempt.current = null;
      scrollToLatest.current = true;
      setDraft(emptyDraft);
      setReply("");
      setShowLinks(false);
      setPage(1);
      setList(null);
      setThread(result);
      show({ kind: "thread", id: result.request.id });
    });
  }

  function sendReply() {
    const body = reply.trim();
    if (!requestId || !body) return;
    void submit(async signal => {
      if (replyAttempt.current?.requestId !== requestId || replyAttempt.current.body !== body) {
        replyAttempt.current = { requestId, body, id: randomUUID() };
      }
      const result = await support.reply(session.token, requestId, { id: replyAttempt.current.id, body }, signal);
      if (signal.aborted) return;
      Keyboard.dismiss();
      replyAttempt.current = null;
      scrollToLatest.current = true;
      setThread(current => mergeSupportThread(current, result));
      setReply("");
    });
  }

  function loadEarlier() {
    const cursor = thread?.messages[0]?.id;
    if (!cursor || !requestId) return;
    void submit(async signal => {
      const earlier = await support.thread(session.token, requestId, signal, cursor);
      if (!signal.aborted) setThread(current => current ? prependSupportMessages(current, earlier) : current);
    });
  }

  const notice = failure ? <Text style={ui.error} accessibilityRole="alert">{failure}</Text> : null;
  const back = <SupportButton label="Torna alle richieste" disabled={busy} onPress={() => show({ kind: "list" })} />;

  if (screen.kind === "new") {
    const chosen = links.find(link => link.id === draft.utenzaId);
    return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={ui.content}>
      <View style={[ui.row, ui.spread]}><Text accessibilityRole="header" style={ui.title}>Nuova richiesta</Text>{back}</View>
      {notice}
      <Text style={ui.label}>Oggetto</Text>
      <TextInput accessibilityLabel="Oggetto" style={ui.input} maxLength={160} editable={!busy} value={draft.subject}
        placeholder="Come possiamo aiutarti?" onChangeText={subject => setDraft(value => ({ ...value, subject }))} />
      <Text style={ui.label}>Argomento</Text>
      <View style={ui.row}>{(Object.keys(supportCategories) as SupportCategory[]).map(category =>
        <Pressable key={category} accessibilityRole="radio" accessibilityState={{ checked: draft.category === category, disabled: busy }}
          disabled={busy} style={[ui.chip, draft.category === category && ui.chipSelected]}
          onPress={() => setDraft(value => ({ ...value, category }))}>
          <Text style={ui.label}>{supportCategories[category]}</Text>
        </Pressable>)}</View>
      <Text style={ui.label}>Utenza (facoltativa)</Text>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: showLinks, disabled: busy }} disabled={busy}
        style={ui.chip} onPress={() => setShowLinks(value => !value)}>
        <Text style={ui.text}>{chosen ? supplyLabel(chosen) : "Richiesta generale"}</Text>
      </Pressable>
      {showLinks && <View style={ui.card}>
        {loading && <ActivityIndicator accessibilityLabel="Caricamento utenze" />}
        {!!linksError && <><Text accessibilityRole="alert" style={ui.error}>{linksError}</Text><SupportButton label="Riprova a caricare le utenze" onPress={reload} /></>}
        {[{ id: null, label: "Richiesta generale" }, ...links.map(link => ({ id: link.id, label: supplyLabel(link) }))].map(option =>
          <Pressable key={option.id ?? "general"} accessibilityRole="radio" accessibilityState={{ checked: draft.utenzaId === option.id }}
            disabled={busy} style={[ui.chip, draft.utenzaId === option.id && ui.chipSelected]} onPress={() => {
              setDraft(value => ({ ...value, utenzaId: option.id }));
              setShowLinks(false);
            }}><Text style={ui.text}>{option.label}</Text></Pressable>)}
      </View>}
      <Text style={ui.label}>Messaggio</Text>
      <TextInput accessibilityLabel="Messaggio per Idromardi" style={[ui.input, styles.description]} multiline maxLength={4000}
        value={draft.body} editable={!busy} onChangeText={body => setDraft(value => ({ ...value, body }))}
        placeholder="Descrivi la richiesta. Per una bolletta, indica il periodo." />
      <SupportButton primary label={busy ? "Invio in corso…" : "Invia richiesta"}
        disabled={busy || !draft.subject.trim() || !draft.body.trim()} onPress={createRequest} />
    </ScrollView>;
  }

  if (screen.kind === "thread") {
    return <View style={ui.flex}>
      <View style={styles.threadHeader}>
        <View style={[ui.row, ui.spread]}>{back}<SupportButton label="Aggiorna" disabled={loading || busy} onPress={reload} /></View>
        {thread && <><Text style={ui.title} accessibilityRole="header">{thread.request.subject}</Text>
          <Text style={ui.muted}>{supportStatuses[thread.request.status]}</Text></>}
        {notice}
      </View>
      {loading && !thread && <ActivityIndicator accessibilityLabel="Caricamento conversazione" />}
      <ScrollView ref={transcript} keyboardShouldPersistTaps="handled" style={ui.flex} contentContainerStyle={ui.content}
        onContentSizeChange={() => {
          if (!scrollToLatest.current || !thread?.messages.length) return;
          scrollToLatest.current = false;
          transcript.current?.scrollToEnd({ animated: false });
        }}>
        {thread?.hasMore && <SupportButton label="Messaggi precedenti" disabled={busy || loading} onPress={loadEarlier} />}
        {thread?.messages.map(message => <View key={message.id} style={[ui.bubble, message.sender === "CUSTOMER" && ui.ownBubble]}>
          <Text style={ui.label}>{message.sender === "CUSTOMER" ? "Tu" : "Idromardi"}</Text>
          <Text style={ui.text} selectable>{message.body}</Text>
          <Text style={ui.muted}>{supportDate(message.created_at)}</Text>
        </View>)}
      </ScrollView>
      {thread && <View style={ui.composer}>
        {thread.request.status === "RESOLVED" && <Text style={ui.muted}>Un nuovo messaggio riaprirà la richiesta.</Text>}
        <TextInput accessibilityLabel="Risposta per Idromardi" style={[ui.input, styles.reply]} multiline maxLength={4000}
          value={reply} editable={!busy} onChangeText={setReply} placeholder="Scrivi agli operatori…" />
        <SupportButton primary label={busy ? "Attendi…" : "Invia messaggio"} disabled={busy || loading || !reply.trim()} onPress={sendReply} />
      </View>}
    </View>;
  }

  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={ui.content}>
    <View style={[ui.row, ui.spread]}>
      <Text accessibilityRole="header" style={ui.title}>Le tue richieste</Text>
      <SupportButton primary label="Nuova richiesta" onPress={() => show({ kind: "new" })} />
    </View>
    <Text style={ui.muted}>Scrivi agli operatori e segui le loro risposte.</Text>
    {notice}
    {loading && <ActivityIndicator accessibilityLabel="Caricamento richieste" />}
    {!loading && list?.items.length === 0 && <Text style={ui.text}>Non hai ancora richieste.</Text>}
    {list?.items.map(item => <Pressable key={item.id} accessibilityRole="button" style={ui.card} onPress={() => openThread(item.id)}>
      <Text style={ui.label}>{item.subject}</Text>
      <Text style={ui.muted}>{supportCategories[item.category]} · {supportDate(item.updated_at)}</Text>
      <View style={ui.row}>
        <Text style={ui.muted}>{supportStatuses[item.status]}</Text>
        {!!item.unread && <Text style={styles.unread}>Nuova risposta</Text>}
      </View>
    </Pressable>)}
    <View style={ui.row}>
      <SupportButton label="Aggiorna" disabled={loading} onPress={reload} />
      {page > 1 && <SupportButton label="Precedente" disabled={loading} onPress={() => { setList(null); setPage(page - 1); }} />}
      {list && page * list.pageSize < list.total && <SupportButton label="Successiva" disabled={loading} onPress={() => { setList(null); setPage(page + 1); }} />}
    </View>
  </ScrollView>;
}

const styles = StyleSheet.create({
  description: { minHeight: 128, textAlignVertical: "top" },
  reply: { maxHeight: 110, textAlignVertical: "top" },
  threadHeader: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 8, gap: 7, borderBottomWidth: 1, borderBottomColor: "#d4ddec" },
  unread: { color: "#154479", fontWeight: "800", backgroundColor: "#e5efff", borderRadius: 8, paddingVertical: 4, paddingHorizontal: 8 },
});
