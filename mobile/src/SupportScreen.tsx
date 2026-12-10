import { useState } from "react";
import { Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import type { Session } from "./api";
import PortalAssistant from "./PortalAssistant";
import SupportRequests from "./SupportRequests";
import { ui, type SupportErrorHandler } from "./support-ui";

export default function SupportScreen({ active, session, onError, onPrivacy }: {
  active: boolean; session: Session; onError: SupportErrorHandler; onPrivacy: () => void;
}) {
  const [section, setSection] = useState<"requests" | "assistant">("requests");
  function show(next: typeof section) {
    Keyboard.dismiss();
    setSection(next);
  }
  return <View style={active ? styles.screen : styles.hidden}>
    <View style={styles.tabs} accessibilityRole="tablist" accessibilityLabel="Opzioni di assistenza">
      {([{ key: "requests", label: "Richieste" }, { key: "assistant", label: "Assistente" }] as const).map(item =>
        <Pressable key={item.key} accessibilityRole="tab" accessibilityState={{ selected: item.key === section }}
          style={[styles.tab, item.key === section && styles.selected]} onPress={() => show(item.key)}>
          <Text style={ui.label}>{item.label}</Text>
        </Pressable>)}
    </View>
    <View style={section === "requests" ? ui.flex : styles.hidden}>
      <SupportRequests active={active && section === "requests"} session={session} onError={onError} />
    </View>
    <View style={section === "assistant" ? ui.flex : styles.hidden}>
      <PortalAssistant session={session} onError={onError} onRequests={() => show("requests")} onPrivacy={onPrivacy} />
    </View>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, minHeight: 0, width: "100%", maxWidth: 660, alignSelf: "center" },
  hidden: { display: "none" },
  tabs: { flexDirection: "row", gap: 4, padding: 4, marginHorizontal: 18, marginTop: 12, marginBottom: 4,
    backgroundColor: "#e5ebf5", borderRadius: 12 },
  tab: { flex: 1, minHeight: 44, padding: 6, alignItems: "center", justifyContent: "center", borderRadius: 8 },
  selected: { backgroundColor: "white" },
});
