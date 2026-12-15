import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAuth } from '@/auth/auth-context';

export function CognitoLogin() {
  const { needsNewPassword, signIn, finishNewPassword, cancelNewPassword } = useAuth();
  const dark = useColorScheme() === 'dark';
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const palette = {
    bg: dark ? '#101521' : '#F6F8FC',
    card: dark ? '#1B2030' : '#FFFFFF',
    text: dark ? '#F6F7FB' : '#182033',
    muted: dark ? '#ADB7C9' : '#68758B',
    border: dark ? '#32384D' : '#E5E9F2',
    field: dark ? '#272E40' : '#F6F8FC',
  };

  async function submit() {
    if (busy) return;
    setError('');
    if (needsNewPassword && (newPassword !== confirmPassword || !newPassword)) {
      setError('Le nouveau mot de passe et sa confirmation doivent être identiques.');
      return;
    }
    setBusy(true);
    try {
      if (needsNewPassword) {
        await finishNewPassword(newPassword);
        setNewPassword('');
        setConfirmPassword('');
      } else {
        await signIn(username, password);
        setPassword('');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Erreur de connexion inattendue.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: palette.bg }}>
      <SafeAreaView style={{ flex: 1 }}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.center} keyboardShouldPersistTaps="handled">
            <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
              <View style={styles.logo}><Text style={styles.logoText}>⌂</Text></View>
              <Text style={[styles.title, { color: palette.text }]}>
                {needsNewPassword ? 'Nouveau mot de passe' : 'Ma maison'}
              </Text>
              <Text style={[styles.subtitle, { color: palette.muted }]}>
                {needsNewPassword
                  ? 'AWS Cognito demande de remplacer ton mot de passe provisoire.'
                  : 'Connecte-toi avec le compte AWS Cognito créé pour le projet.'}
              </Text>

              {!needsNewPassword ? (
                <>
                  <Text style={[styles.label, { color: palette.text }]}>Identifiant</Text>
                  <TextInput
                    accessibilityLabel="Identifiant Cognito"
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!busy}
                    value={username}
                    onChangeText={setUsername}
                    placeholder="Nom d’utilisateur ou email"
                    placeholderTextColor={palette.muted}
                    style={[styles.field, { backgroundColor: palette.field, borderColor: palette.border, color: palette.text }]}
                  />
                  <Text style={[styles.label, { color: palette.text }]}>Mot de passe</Text>
                  <TextInput
                    accessibilityLabel="Mot de passe Cognito"
                    autoCapitalize="none"
                    secureTextEntry
                    editable={!busy}
                    value={password}
                    onChangeText={setPassword}
                    placeholder="Mot de passe"
                    placeholderTextColor={palette.muted}
                    style={[styles.field, { backgroundColor: palette.field, borderColor: palette.border, color: palette.text }]}
                  />
                </>
              ) : (
                <>
                  <Text style={[styles.label, { color: palette.text }]}>Nouveau mot de passe</Text>
                  <TextInput
                    accessibilityLabel="Nouveau mot de passe"
                    secureTextEntry
                    autoCapitalize="none"
                    editable={!busy}
                    value={newPassword}
                    onChangeText={setNewPassword}
                    placeholder="Nouveau mot de passe"
                    placeholderTextColor={palette.muted}
                    style={[styles.field, { backgroundColor: palette.field, borderColor: palette.border, color: palette.text }]}
                  />
                  <Text style={[styles.label, { color: palette.text }]}>Confirmation</Text>
                  <TextInput
                    accessibilityLabel="Confirmer le nouveau mot de passe"
                    secureTextEntry
                    autoCapitalize="none"
                    editable={!busy}
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                    placeholder="Confirmer le mot de passe"
                    placeholderTextColor={palette.muted}
                    style={[styles.field, { backgroundColor: palette.field, borderColor: palette.border, color: palette.text }]}
                  />
                </>
              )}

              {!!error && <Text style={styles.error} accessibilityRole="alert">{error}</Text>}
              <Pressable
                disabled={busy}
                onPress={submit}
                accessibilityRole="button"
                style={({ pressed }) => [styles.submit, (busy || pressed) && { opacity: 0.7 }]}>
                {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.submitText}>
                  {needsNewPassword ? 'Valider le mot de passe' : 'Se connecter'}
                </Text>}
              </Pressable>
              {needsNewPassword && (
                <Pressable onPress={() => { cancelNewPassword(); setError(''); }} disabled={busy}>
                  <Text style={[styles.cancel, { color: palette.muted }]}>Retour à la connexion</Text>
                </Pressable>
              )}
              <Text style={[styles.footnote, { color: palette.muted }]}>
                Phase 1 : authentification Cognito. Les LED restent en mode démonstration ; MQTT sera ajouté après validation des permissions AWS.
              </Text>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 28 },
  card: { width: '100%', maxWidth: 430, borderRadius: 22, borderWidth: 1, padding: 24, gap: 12 },
  logo: { width: 52, height: 52, borderRadius: 16, backgroundColor: '#5748B5', justifyContent: 'center', alignItems: 'center' },
  logoText: { fontSize: 32, color: '#FFFFFF', lineHeight: 40 },
  title: { fontSize: 29, fontWeight: '800', marginTop: 4 },
  subtitle: { fontSize: 13, lineHeight: 19, marginBottom: 8 },
  label: { fontSize: 13, fontWeight: '700' },
  field: { borderWidth: 1, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 14, fontSize: 15 },
  submit: { backgroundColor: '#5748B5', borderRadius: 12, minHeight: 48, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  submitText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
  error: { borderRadius: 8, padding: 10, backgroundColor: '#FCE8E8', color: '#A31C23', fontSize: 13 },
  cancel: { textAlign: 'center', paddingVertical: 6, fontWeight: '600' },
  footnote: { marginTop: 6, fontSize: 11, lineHeight: 17 },
});
