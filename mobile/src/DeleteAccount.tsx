import { useState } from "react";
import { Alert, Keyboard, Text, TextInput, View } from "react-native";
import { SupportButton, ui } from "./support-ui";

export default function DeleteAccount({ busy, onDelete }: { busy: boolean; onDelete: (password: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [password, setPassword] = useState("");

  function confirm() {
    const currentPassword = password;
    if (!currentPassword || busy) return;
    Keyboard.dismiss();
    Alert.alert("Eliminare l’account?", "L’operazione è definitiva e vale anche per il portale clienti.", [
      { text: "Annulla", style: "cancel" },
      { text: "Elimina account", style: "destructive", onPress: () => { setPassword(""); onDelete(currentPassword); } },
    ]);
  }

  return <View style={ui.card}>
    <Text style={ui.title} accessibilityRole="header">Elimina account</Text>
    <Text style={ui.text}>Rimuovi l’accesso all’app e al portale, le richieste di assistenza e i dati di recupero. Le bollette e le letture già trasmesse restano associate all’utenza. Le letture in verifica vengono ritirate.</Text>
    {confirming ? <>
      <TextInput accessibilityLabel="Password attuale" placeholder="Password attuale" style={ui.input}
        value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoCorrect={false}
        autoComplete="current-password" maxLength={256} editable={!busy} />
      <View style={ui.row}>
        <SupportButton label="Annulla" disabled={busy} onPress={() => { setPassword(""); setConfirming(false); }} />
        <SupportButton label={busy ? "Eliminazione in corso…" : "Continua"} primary disabled={busy || !password} onPress={confirm} />
      </View>
    </> : <SupportButton label="Elimina account" disabled={busy} onPress={() => setConfirming(true)} />}
  </View>;
}
