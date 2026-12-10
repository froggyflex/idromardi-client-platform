import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { askPortalAssistant, type Session } from "./api";
import { SupportButton, ui, type SupportErrorHandler } from "./support-ui";

type Message = { role: "user" | "assistant"; text: string };
const suggestions = ["Qual è la mia ultima bolletta?", "Dove trovo il PDF?", "Qual è il mio ultimo consumo?"];

export default function PortalAssistant({ session, onError, onRequests, onPrivacy }: {
  session: Session; onError: SupportErrorHandler; onRequests: () => void; onPrivacy: () => void;
}) {
  const [allowed, setAllowed] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [failedQuestion, setFailedQuestion] = useState("");
  const request = useRef<AbortController | null>(null);
  const scroll = useRef<ScrollView>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function send(question: string, retry = false) {
    const text = question.trim();
    if (!allowed || !text || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    setFailedQuestion("");
    if (!retry) {
      setMessages(previous => [...previous, { role: "user", text }]);
      setDraft("");
    }
    Keyboard.dismiss();
    try {
      const answer = await askPortalAssistant(session.token, text, controller.signal);
      if (!controller.signal.aborted) setMessages(previous => [...previous, { role: "assistant", text: answer }]);
    } catch (failure) {
      if (!controller.signal.aborted) {
        await onError(failure, session, message => { setError(message); setFailedQuestion(text); });
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function revoke() {
    request.current?.abort();
    setLoading(false);
    setAllowed(false);
    setMessages([]);
    setDraft("");
    setError("");
    setFailedQuestion("");
  }

  if (!allowed) return <ScrollView contentContainerStyle={ui.content}>
    <Text accessibilityRole="header" style={ui.title}>Usa l’assistente AI</Text>
    <Text style={ui.text}>Per rispondere, OpenAI riceve la tua domanda e un riepilogo delle bollette con periodo, consumo, importo e stato. Evita di scrivere dati personali, password o codici di accesso.</Text>
    <Text style={ui.muted}>Il consenso vale per questa sessione. Puoi revocarlo quando vuoi o contattare direttamente un operatore.</Text>
    <SupportButton primary label="Acconsento e apro l’assistente" onPress={() => setAllowed(true)} />
    <SupportButton label="Informativa sulla privacy" onPress={onPrivacy} />
    <SupportButton label="Parla con un operatore" onPress={onRequests} />
  </ScrollView>;

  return <View style={ui.flex}>
    <ScrollView ref={scroll} style={ui.flex} keyboardShouldPersistTaps="handled" contentContainerStyle={ui.content}
      onContentSizeChange={() => { if (messages.length) scroll.current?.scrollToEnd({ animated: false }); }}>
      {!messages.length && <>
        <Text accessibilityRole="header" style={ui.title}>Come posso aiutarti?</Text>
        <Text style={ui.muted}>Chiedi informazioni sulle tue bollette, sui consumi o sulla tua utenza.</Text>
        {suggestions.map(question => <Pressable key={question} accessibilityRole="button"
          style={ui.chip} onPress={() => void send(question)}><Text style={ui.label}>{question}</Text></Pressable>)}
      </>}
      {messages.map((message, index) => <View key={index} style={[ui.bubble, message.role === "user" && ui.ownBubble]}>
        <Text style={ui.label}>{message.role === "user" ? "Tu" : "Assistente"}</Text>
        <Text style={ui.text} selectable accessibilityLiveRegion={message.role === "assistant" ? "polite" : undefined}>{message.text}</Text>
      </View>)}
      {loading && <View style={ui.row}><ActivityIndicator /><Text style={ui.muted} accessibilityLiveRegion="polite">Sto cercando una risposta…</Text></View>}
      {!!error && <View style={ui.card}>
        <Text style={ui.error} accessibilityRole="alert">{error}</Text>
        <SupportButton label="Riprova" disabled={loading} onPress={() => void send(failedQuestion, true)} />
      </View>}
    </ScrollView>
    <View style={ui.composer}>
      <View style={styles.composeRow}>
        <TextInput accessibilityLabel="Domanda per l’assistente" style={[ui.input, styles.input]} placeholder="Scrivi una domanda…"
          value={draft} maxLength={2000} multiline editable={!loading} onChangeText={setDraft} />
        <SupportButton primary label="Invia" disabled={loading || !draft.trim()} onPress={() => void send(draft)} />
      </View>
      <View style={ui.row}>
        <Pressable accessibilityRole="button" onPress={onRequests} style={styles.operator}><Text style={ui.label}>Parla con un operatore</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={revoke} style={styles.operator}><Text style={ui.muted}>Revoca consenso</Text></Pressable>
      </View>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  composeRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  input: { flex: 1, minWidth: 0, maxHeight: 105 },
  operator: { minHeight: 44, alignItems: "center", justifyContent: "center" },
});
