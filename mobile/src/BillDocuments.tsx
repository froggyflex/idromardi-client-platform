import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { listBills, type BillDocument, type Session } from "./api";
import { billPdfUrl, billYear, filterBills } from "./bills";

const pageSize = 10;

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
  const [openError, setOpenError] = useState("");
  useEffect(() => {
    let active = true;
    listBills(session.token, supplyId).then(result => {
      if (active) setBills(result.bills);
    }).catch(failure => {
      if (active) return onError(failure, session, setError);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [session, supplyId, requestNumber, onError]);

  const years = useMemo(() => [...new Set((bills ?? []).map(billYear).filter(Boolean))].sort().reverse(), [bills]);
  const matches = useMemo(() => filterBills(bills ?? [], search, years.includes(year) ? year : ""), [bills, search, year, years]);

  function reload() {
    setOpenError(""); setError(""); setLoading(true);
    setRequestNumber(value => value + 1);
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
      {!!openError && <Text accessibilityRole="alert" style={styles.body}>{openError}</Text>}
      {matches.slice(0, limit).map(bill => {
        const pdf = billPdfUrl(bill.fileUrl);
        return <View key={bill.id} style={styles.card}>
          <View style={styles.billText}>
            <Text style={styles.billTitle}>{bill.period}</Text>
            <Text style={styles.body}>{bill.filename}</Text>
            {!!bill.date && <Text style={styles.body}>Disponibile dal {bill.date}</Text>}
            {!pdf && <Text style={styles.body}>PDF non disponibile</Text>}
          </View>
          {pdf && <Pressable accessibilityRole="link" accessibilityLabel={`Apri PDF, ${bill.period}`} style={styles.pdf}
            onPress={() => { setOpenError(""); void Linking.openURL(pdf).catch(() => setOpenError("Impossibile aprire il PDF. Riprova.")); }}>
            <Text style={styles.action}>Apri PDF</Text>
            <SymbolView name={{ ios: "arrow.up.right", android: "open_in_new", web: "open_in_new" }} size={17} tintColor="#162445" />
          </Pressable>}
        </View>;
      })}
      {matches.length > limit && <Pressable accessibilityRole="button" onPress={() => setLimit(value => value + pageSize)} style={styles.more}>
        <Text style={styles.action}>Mostra altre bollette</Text>
      </Pressable>}
    </>}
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
});
