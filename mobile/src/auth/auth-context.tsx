import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

import {
  getCognitoIdentityId,
  loginWithPassword,
  respondToNewPassword,
  type LoginResult,
  type NewPasswordChallenge,
} from '@/services/cognito-auth';

type PublicSession = { username: string; identityId: string };

type AuthContextValue = {
  session: PublicSession | null;
  needsNewPassword: boolean;
  signIn: (username: string, password: string) => Promise<void>;
  finishNewPassword: (password: string) => Promise<void>;
  cancelNewPassword: () => void;
  signOut: () => void;
  /** Réservé à la future intégration MQTT : ne jamais afficher ou journaliser le token. */
  getIdToken: () => string | null;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<PublicSession | null>(null);
  const [needsNewPassword, setNeedsNewPassword] = useState(false);
  const tokenRef = useRef<string | null>(null);
  const pendingRef = useRef<NewPasswordChallenge | null>(null);
  const usernameRef = useRef('');

  const consumeLoginResult = useCallback(async (result: LoginResult) => {
    if (result.kind === 'new-password') {
      pendingRef.current = result;
      setNeedsNewPassword(true);
      return;
    }
    const identityId = await getCognitoIdentityId(result.tokens.idToken);
    // Le token n'est sauvegardé qu'en mémoire après obtention de l'identité.
    tokenRef.current = result.tokens.idToken;
    pendingRef.current = null;
    setNeedsNewPassword(false);
    setSession({ username: usernameRef.current, identityId });
  }, []);

  const signIn = useCallback(async (username: string, password: string) => {
    const trimmed = username.trim();
    if (!trimmed || !password) throw new Error('Renseigne ton identifiant et ton mot de passe.');
    usernameRef.current = trimmed;
    const result = await loginWithPassword(trimmed, password);
    await consumeLoginResult(result);
  }, [consumeLoginResult]);

  const finishNewPassword = useCallback(async (newPassword: string) => {
    if (!pendingRef.current) throw new Error('La demande de changement de mot de passe a expiré.');
    const result = await respondToNewPassword(pendingRef.current, newPassword);
    await consumeLoginResult(result);
  }, [consumeLoginResult]);

  const cancelNewPassword = useCallback(() => {
    pendingRef.current = null;
    setNeedsNewPassword(false);
  }, []);

  const signOut = useCallback(() => {
    tokenRef.current = null;
    pendingRef.current = null;
    usernameRef.current = '';
    setSession(null);
    setNeedsNewPassword(false);
  }, []);

  const getIdToken = useCallback(() => tokenRef.current, []);

  const value = useMemo(() => ({
    session, needsNewPassword, signIn, finishNewPassword, cancelNewPassword, signOut, getIdToken,
  }), [session, needsNewPassword, signIn, finishNewPassword, cancelNewPassword, signOut, getIdToken]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth doit être utilisé sous AuthProvider.');
  return context;
}
