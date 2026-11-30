import { StyleSheet, Text, View } from "react-native";
import type { ReadingSummary, Receipt } from "./api";
import { dateTime, formatDate, number, periodName } from "./reading";

export const statusLabel = { TO_BE_ACCEPTED: "In attesa di verifica", ACCEPTED: "Accettata", REJECTED: "Respinta" };
const readingStates: Record<string, string> = { X: "Presunta", Y: "Contatore illeggibile o fermo", B: "Contatore bloccato", C: "Disabilitata", S: "Contatore sostituito" };

export function HistorySummary({ summary }: { summary: ReadingSummary }) {
  return <>
    <View style={styles.summary}>
      <Text accessibilityRole="header" style={styles.title}>Consumo medio per periodo</Text>
      {summary.average === null ? <Text style={styles.secondary}>Servono due letture confrontabili per calcolare il consumo.</Text> : <>
        <Text style={styles.average}>{number.format(summary.average)} m³</Text>
        <Text style={styles.secondary}>{summary.count === 1 ? "Da 1 periodo confrontabile" : `Da ${summary.count} periodi confrontabili`}</Text>
      </>}
    </View>
    <Text accessibilityRole="header" style={styles.title}>Ultime 3 letture ufficiali</Text>
    {summary.recent.length === 0 && <Text style={styles.secondary}>Nessuna lettura ufficiale disponibile.</Text>}
    {summary.recent.map(reading => (
      <View key={reading.id} style={styles.card}>
        <View style={styles.row}>
          <Text style={styles.value}>{number.format(reading.value)} m³</Text>
          <Text style={[styles.badge, styles.accepted]}>{readingStates[reading.state] ?? "Registrata"}</Text>
        </View>
        <Text style={styles.secondary}>{reading.readOn ? `${formatDate(reading.readOn)} · ` : ""}Periodo {periodName(reading.period)}</Text>
        {reading.consumption !== null && <Text style={styles.detail}>Consumo del periodo · {number.format(reading.consumption)} m³</Text>}
      </View>
    ))}
  </>;
}

export function HistoryReceipt({ record }: { record: Receipt }) {
  const badgeStyle = record.status === "ACCEPTED" ? styles.accepted : record.status === "REJECTED" ? styles.rejected : styles.pending;
  return <View style={styles.card}>
    <View style={styles.row}>
      <Text style={styles.value}>{number.format(record.value)} m³</Text>
      <Text style={[styles.badge, badgeStyle]}>{statusLabel[record.status]}</Text>
    </View>
    <Text style={styles.secondary}>{dateTime.format(new Date(record.submittedAt))} · Periodo {periodName(record.period)}</Text>
    {record.hasPhoto && <Text style={styles.detail}>Foto allegata</Text>}
    {record.reason && <Text style={styles.detail}>{record.reason}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  summary: { backgroundColor: "#eaf1fb", borderColor: "#cedaed", borderWidth: 1, borderRadius: 16, padding: 18, gap: 5 },
  title: { color: "#162445", fontSize: 18, fontWeight: "700" },
  average: { color: "#162445", fontSize: 34, fontWeight: "800", fontVariant: ["tabular-nums"] },
  card: { backgroundColor: "white", borderWidth: 1, borderColor: "#d4ddec", borderRadius: 14, padding: 14, gap: 5 },
  row: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 6 },
  value: { color: "#162445", fontSize: 22, fontWeight: "800", fontVariant: ["tabular-nums"] },
  secondary: { color: "#465571", fontSize: 15 },
  detail: { color: "#263857", fontSize: 14 },
  badge: { borderRadius: 20, paddingHorizontal: 9, paddingVertical: 5, fontSize: 12, fontWeight: "700" },
  accepted: { color: "#14532d", backgroundColor: "#daf2e1" },
  pending: { color: "#713d12", backgroundColor: "#fff0ce" },
  rejected: { color: "#85162c", backgroundColor: "#fbe6ea" },
});
