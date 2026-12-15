/**
 * Authentification Cognito pour Expo Go, via l'API HTTPS officielle.
 * Pas d'Amplify ni de dépendance native. Aucun secret AWS embarqué.
 * Pour cette V1, la session est uniquement conservée en mémoire.
 */

export type AuthTokens = {
  idToken: string;
};

export type NewPasswordChallenge = {
  kind: 'new-password';
  session: string;
  username: string;
};

export type LoginResult =
  | { kind: 'authenticated'; tokens: AuthTokens }
  | NewPasswordChallenge;

interface CognitoResponse {
  AuthenticationResult?: { IdToken?: string };
  ChallengeName?: string;
  ChallengeParameters?: Record<string, string>;
  Session?: string;
}

interface IdentityResponse {
  IdentityId?: string;
}

export const cognitoConfig = {
  region: process.env.EXPO_PUBLIC_AWS_REGION ?? '',
  userPoolId: process.env.EXPO_PUBLIC_COGNITO_USER_POOL_ID ?? '',
  clientId: process.env.EXPO_PUBLIC_COGNITO_CLIENT_ID ?? '',
  identityPoolId: process.env.EXPO_PUBLIC_COGNITO_IDENTITY_POOL_ID ?? '',
};

function checkConfig() {
  const { region, userPoolId, clientId, identityPoolId } = cognitoConfig;
  if (!region || !userPoolId || !clientId || !identityPoolId) {
    throw new Error('Configuration Cognito incomplète : vérifiez mobile/.env et redémarrez Expo avec -c.');
  }
  if (!userPoolId.startsWith(`${region}_`) || !identityPoolId.startsWith(`${region}:`)) {
    throw new Error('Les régions AWS du User Pool, de l’Identity Pool et de l’application ne correspondent pas.');
  }
}

function friendlyAwsError(code: string, message: string): Error {
  switch (code.split('#').pop()?.split(':')[0]) {
    case 'NotAuthorizedException':
      return new Error('Identifiant ou mot de passe incorrect, ou accès non autorisé par Cognito.');
    case 'UserNotConfirmedException':
      return new Error('Votre compte Cognito n’est pas encore confirmé.');
    case 'PasswordResetRequiredException':
      return new Error('Une réinitialisation du mot de passe est nécessaire côté Cognito.');
    case 'TooManyRequestsException':
    case 'LimitExceededException':
      return new Error('Trop de tentatives. Réessayez ultérieurement.');
    case 'InvalidPasswordException':
      return new Error('Mot de passe refusé : respectez la politique de sécurité du User Pool.');
    case 'InvalidParameterException':
      return new Error(`Paramètres Cognito refusés : ${message || 'configuration à vérifier'}`);
    case 'InvalidIdentityPoolConfigurationException':
      return new Error('Identity Pool mal configuré : faites vérifier son fournisseur et le rôle IAM.');
    case 'ResourceNotFoundException':
      return new Error('Ressource AWS introuvable : vérifiez la région et les identifiants Cognito.');
    default:
      return new Error(message || `Erreur AWS : ${code || 'inconnue'}`);
  }
}

async function callAws<T>(endpoint: string, target: string, payload: Record<string, unknown>): Promise<T> {
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': target,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error('Impossible de joindre AWS. Vérifiez la connexion Internet du téléphone.');
  }

  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? JSON.parse(text) as Record<string, unknown> : {};
  } catch {
    throw new Error('Réponse AWS illisible.');
  }

  if (!response.ok) {
    const code = String(body.__type ?? body.code ?? body.Code ?? response.status);
    const message = String(body.message ?? body.Message ?? '');
    throw friendlyAwsError(code, message);
  }
  return body as T;
}

function parseLoginResponse(data: CognitoResponse, username: string): LoginResult {
  const idToken = data.AuthenticationResult?.IdToken;
  if (idToken) return { kind: 'authenticated', tokens: { idToken } };

  if (data.ChallengeName === 'NEW_PASSWORD_REQUIRED' && data.Session) {
    const requiredRaw = data.ChallengeParameters?.requiredAttributes;
    if (requiredRaw) {
      let required: string[] = [];
      try { required = JSON.parse(requiredRaw) as string[]; } catch { required = [requiredRaw]; }
      if (required.length > 0) {
        throw new Error(`Cognito réclame également les attributs ${required.join(', ')}. Demandez à votre collègue de les renseigner sur le compte de test.`);
      }
    }
    return {
      kind: 'new-password',
      session: data.Session,
      username: data.ChallengeParameters?.USER_ID_FOR_SRP || username,
    };
  }

  if (data.ChallengeName) {
    throw new Error(`Défi Cognito « ${data.ChallengeName} » non géré dans cette V1. Faites vérifier les méthodes d’authentification activées.`);
  }
  throw new Error('Cognito n’a renvoyé ni token ni défi exploitable.');
}

export async function loginWithPassword(username: string, password: string): Promise<LoginResult> {
  checkConfig();
  const response = await callAws<CognitoResponse>(
    `https://cognito-idp.${cognitoConfig.region}.amazonaws.com/`,
    'AWSCognitoIdentityProviderService.InitiateAuth',
    {
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: cognitoConfig.clientId,
      AuthParameters: { USERNAME: username.trim(), PASSWORD: password },
    },
  );
  return parseLoginResponse(response, username.trim());
}

export async function respondToNewPassword(challenge: NewPasswordChallenge, newPassword: string): Promise<LoginResult> {
  checkConfig();
  const response = await callAws<CognitoResponse>(
    `https://cognito-idp.${cognitoConfig.region}.amazonaws.com/`,
    'AWSCognitoIdentityProviderService.RespondToAuthChallenge',
    {
      ClientId: cognitoConfig.clientId,
      ChallengeName: 'NEW_PASSWORD_REQUIRED',
      Session: challenge.session,
      ChallengeResponses: {
        USERNAME: challenge.username,
        NEW_PASSWORD: newPassword,
      },
    },
  );
  return parseLoginResponse(response, challenge.username);
}

export async function getCognitoIdentityId(idToken: string): Promise<string> {
  checkConfig();
  const loginProvider = `cognito-idp.${cognitoConfig.region}.amazonaws.com/${cognitoConfig.userPoolId}`;
  const response = await callAws<IdentityResponse>(
    `https://cognito-identity.${cognitoConfig.region}.amazonaws.com/`,
    'com.amazonaws.cognito.identity.model.AWSCognitoIdentityService.GetId',
    {
      IdentityPoolId: cognitoConfig.identityPoolId,
      Logins: { [loginProvider]: idToken },
    },
  );
  if (!response.IdentityId) {
    throw new Error('Identity Pool : aucun Identity ID retourné par AWS.');
  }
  return response.IdentityId;
}

/** Identifiants AWS éphémères, obtenus uniquement pendant la session. Ne jamais journaliser. */
export type AwsTemporaryCredentials = {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  expiresAt: number;
};

type TemporaryCredentialsResponse = {
  Credentials?: {
    AccessKeyId?: string;
    SecretKey?: string;
    SessionToken?: string;
    Expiration?: string | number;
  };
};

export async function getTemporaryAwsCredentials(identityId: string, idToken: string): Promise<AwsTemporaryCredentials> {
  checkConfig();
  const provider = `cognito-idp.${cognitoConfig.region}.amazonaws.com/${cognitoConfig.userPoolId}`;
  const data = await callAws<TemporaryCredentialsResponse>(
    `https://cognito-identity.${cognitoConfig.region}.amazonaws.com/`,
    'com.amazonaws.cognito.identity.model.AWSCognitoIdentityService.GetCredentialsForIdentity',
    { IdentityId: identityId, Logins: { [provider]: idToken } },
  );
  const value = data.Credentials;
  if (!value?.AccessKeyId || !value.SecretKey || !value.SessionToken || !value.Expiration) {
    throw new Error('AWS Cognito n’a pas renvoyé d’identifiants temporaires complets. Vérifier le rôle de l’Identity Pool.');
  }
  const rawExpiry = typeof value.Expiration === 'number'
    ? (value.Expiration < 1e12 ? value.Expiration * 1000 : value.Expiration)
    : Date.parse(value.Expiration);
  if (!Number.isFinite(rawExpiry)) throw new Error('Date d’expiration AWS non reconnue.');
  return {
    accessKeyId: value.AccessKeyId,
    secretAccessKey: value.SecretKey,
    sessionToken: value.SessionToken,
    expiresAt: rawExpiry,
  };
}
