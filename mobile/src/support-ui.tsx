import { Pressable, StyleSheet, Text, type PressableProps } from "react-native";
import type { Session, SupportCategory, SupportStatus } from "./api";

const navy = "#162445";
export const supportCategories: Record<SupportCategory, string> = {
  BILLING: "Bollette e pagamenti", READING: "Letture e contatori", PROFILE: "Profilo e accesso", OTHER: "Altra richiesta",
};
export const supportStatuses: Record<SupportStatus, string> = {
  NEW: "Ricevuta", IN_PROGRESS: "In lavorazione", WAITING_CUSTOMER: "In attesa della tua risposta", RESOLVED: "Risolta",
};
export type SupportErrorHandler = (failure: unknown, session: Session, report: (message: string) => void) => Promise<void>;

const date = new Intl.DateTimeFormat("it-IT", { dateStyle: "short", timeStyle: "short" });
export function supportDate(value: string) {
  const parsed = new Date(value.replace(" ", "T"));
  return Number.isNaN(parsed.getTime()) ? "" : date.format(parsed);
}

export function SupportButton({ label, primary = false, ...props }: PressableProps & { label: string; primary?: boolean }) {
  return <Pressable {...props} accessibilityRole="button" accessibilityState={{ disabled: Boolean(props.disabled) }}
    style={({ pressed }) => [ui.button, primary && ui.primary, (pressed || props.disabled) && ui.dimmed]}>
    <Text style={[ui.label, primary && ui.primaryText]}>{label}</Text>
  </Pressable>;
}

export const ui = StyleSheet.create({
  flex: { flex: 1, minHeight: 0 },
  content: { padding: 18, gap: 12 },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  spread: { justifyContent: "space-between" },
  card: { backgroundColor: "white", borderWidth: 1, borderColor: "#d4ddec", borderRadius: 13, padding: 14, gap: 7 },
  title: { color: navy, fontSize: 21, fontWeight: "800" },
  label: { color: navy, fontWeight: "700", fontSize: 15 },
  text: { color: navy, fontSize: 16 },
  muted: { color: "#465571", fontSize: 14 },
  error: { color: "#85162c", fontSize: 15, backgroundColor: "#fbe6ea", padding: 12, borderRadius: 9 },
  button: { minHeight: 44, paddingHorizontal: 13, paddingVertical: 9, alignItems: "center", justifyContent: "center",
    borderRadius: 9, backgroundColor: "white", borderWidth: 1, borderColor: "#a8b6ce" },
  primary: { backgroundColor: "#ac1632", borderColor: "#ac1632" },
  primaryText: { color: "white" },
  dimmed: { opacity: 0.6 },
  input: { color: navy, backgroundColor: "white", borderWidth: 1, borderColor: "#8193b6", borderRadius: 10,
    minHeight: 46, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  chip: { backgroundColor: "#eff3f9", minHeight: 44, paddingVertical: 8, paddingHorizontal: 12, justifyContent: "center",
    borderWidth: 1, borderColor: "#d4ddec", borderRadius: 9 },
  chipSelected: { backgroundColor: "#e5efff", borderColor: "#547cae" },
  bubble: { maxWidth: "90%", alignSelf: "flex-start", backgroundColor: "white", borderColor: "#d4ddec", borderWidth: 1,
    borderRadius: 13, gap: 5, padding: 12 },
  ownBubble: { alignSelf: "flex-end", backgroundColor: "#e8f0fc", borderColor: "#c5d8f1" },
  composer: { paddingHorizontal: 18, paddingVertical: 10, gap: 7, borderTopWidth: 1, borderTopColor: "#d4ddec",
    backgroundColor: "white" },
});
