/**
 * URL AWS IoT MQTT/WSS pré-signée SigV4.
 * IMPORTANT : AWS IoT, contrairement à d'autres services AWS, exige que
 * X-Amz-Security-Token soit ajouté APRES le calcul de la signature.
 * Ref: https://docs.aws.amazon.com/iot/latest/developerguide/iam-users-groups-roles.html
 * Aucune donnée de signature / clé temporaire ne doit être loggée.
 */
import * as CryptoJS from 'crypto-js';

import type { AwsTemporaryCredentials } from '@/services/cognito-auth';

function percentEncode(value: string) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function createSignedIotUrl(endpoint: string, region: string, credentials: AwsTemporaryCredentials): string {
  if (!/^[a-z0-9.-]+\.amazonaws\.com$/.test(endpoint)) {
    throw new Error('Endpoint AWS IoT invalide. Vérifiez EXPO_PUBLIC_IOT_ENDPOINT.');
  }
  if (!/^[a-z]{2}-[a-z]+-\d+$/.test(region)) {
    throw new Error('Région AWS invalide.');
  }
  if (credentials.expiresAt <= Date.now() + 30_000) {
    throw new Error('Identifiants AWS temporaires expirés. Déconnecte-toi de Cognito puis reconnecte-toi.');
  }

  const dateTime = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = dateTime.slice(0, 8);
  const service = 'iotdevicegateway';
  const scope = `${date}/${region}/${service}/aws4_request`;
  const params: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${credentials.accessKeyId}/${scope}`,
    'X-Amz-Date': dateTime,
    'X-Amz-Expires': '300',
    'X-Amz-SignedHeaders': 'host',
  };
  const canonicalQuery = Object.entries(params)
    .sort(([left], [right]) => left.localeCompare(right, 'en'))
    .map(([key, value]) => `${percentEncode(key)}=${percentEncode(value)}`)
    .join('&');
  const payloadHash = CryptoJS.SHA256('').toString(CryptoJS.enc.Hex);
  const canonicalRequest = `GET\n/mqtt\n${canonicalQuery}\nhost:${endpoint}\n\nhost\n${payloadHash}`;
  const toSign = `AWS4-HMAC-SHA256\n${dateTime}\n${scope}\n${CryptoJS.SHA256(canonicalRequest).toString(CryptoJS.enc.Hex)}`;

  const dateKey = CryptoJS.HmacSHA256(date, `AWS4${credentials.secretAccessKey}`);
  const regionKey = CryptoJS.HmacSHA256(region, dateKey);
  const serviceKey = CryptoJS.HmacSHA256(service, regionKey);
  const signingKey = CryptoJS.HmacSHA256('aws4_request', serviceKey);
  const signature = CryptoJS.HmacSHA256(toSign, signingKey).toString(CryptoJS.enc.Hex);

  // AWS IoT : le jeton de session est transmis dans l'URL mais non signé.
  return `wss://${endpoint}/mqtt?${canonicalQuery}&X-Amz-Signature=${signature}&X-Amz-Security-Token=${percentEncode(credentials.sessionToken)}`;
}
