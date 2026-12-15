import { Pressable, StyleSheet, Text, View, useColorScheme } from 'react-native';

import { useAuth } from '@/auth/auth-context';

export function AwsSessionCard() {
  const { session, signOut } = useAuth();
  const dark = useColorScheme() === 'dark';
  if (!session) return null;
  return (
    <View style={[styles.card, { backgroundColor: dark ? '#1B2030' : '#FFFFFF', borderColor: dark ? '#32384D' : '#E5E9F2' }]}>
      <Text style={[styles.title, { color: dark ? '#F6F7FB' : '#182033' }]}>Compte AWS Cognito connecté</Text>
      <Text style={[styles.label, { color: dark ? '#ADB7C9' : '#68758B' }]}>Utilisateur : {session.username}</Text>
      <Text style={[styles.label, { color: dark ? '#ADB7C9' : '#68758B' }]}>Cognito Identity ID :</Text>
      <Text selectable style={[styles.id, { color: dark ? '#F6F7FB' : '#182033' }]}>{session.identityId}</Text>
      <Text style={[styles.hint, { color: dark ? '#ADB7C9' : '#68758B' }]}>
        Communique cet identifiant (pas ton mot de passe) à ton collègue pour qu’il lui attribue la policy AWS IoT.
      </Text>
      <Pressable accessibilityRole="button" onPress={signOut} style={styles.logout}>
        <Text style={styles.logoutText}>Se déconnecter</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, padding: 18, borderRadius: 18, gap: 8 },
  title: { fontSize: 17, fontWeight: '800' },
  label: { fontSize: 12 },
  id: { fontWeight: '700', fontSize: 13 },
  hint: { fontSize: 12, lineHeight: 18 },
  logout: { alignSelf: 'flex-start', marginTop: 6, paddingVertical: 9, paddingHorizontal: 14, borderRadius: 10, backgroundColor: '#5748B5' },
  logoutText: { color: '#FFFFFF', fontWeight: '700' },
});
