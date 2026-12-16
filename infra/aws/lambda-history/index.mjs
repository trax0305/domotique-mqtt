// Lambda : lecture de l'historique de luminosité pour l'application mobile.
// Exposée par une Lambda Function URL en mode AWS_IAM : seule une requête
// signée SigV4 avec les identifiants temporaires Cognito (rôle authentifié)
// peut l'appeler. L'application ne connaît aucun token InfluxDB.
//
// GET /history?range=24h&points=120&deviceId=esp32-01
//
// Variables d'environnement (console Lambda, JAMAIS dans Git) :
//   INFLUX_URL    ex. https://eu-central-1-1.aws.cloud2.influxdata.com
//   INFLUX_BUCKET ex. domotique
//   INFLUX_TOKEN  token en LECTURE SEULE sur le bucket

const { INFLUX_URL, INFLUX_BUCKET, INFLUX_TOKEN } = process.env;

// Listes blanches : aucune valeur reçue n'est insérée telle quelle dans la requête.
const RANGES = { '1h': 3600, '6h': 6 * 3600, '24h': 24 * 3600, '7d': 7 * 24 * 3600 };
const DEVICES = new Set(['esp32-01']);
const POINTS_DEFAULT = 120;
const POINTS_MIN = 10;
const POINTS_MAX = 300;
const STEP_MIN_S = 10; // l'ESP32 mesure toutes les 5 s environ

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});
const fail = (statusCode, error, message) => json(statusCode, { error, message });

async function influxql(q) {
  const url = `${INFLUX_URL.replace(/\/+$/, '')}/query` +
    `?db=${encodeURIComponent(INFLUX_BUCKET)}&epoch=ms&q=${encodeURIComponent(q)}`;
  const res = await fetch(url, { headers: { Authorization: `Token ${INFLUX_TOKEN}`, Accept: 'application/json' } });
  if (!res.ok) throw new Error(`InfluxDB ${res.status} : ${(await res.text()).slice(0, 300)}`);
  const body = await res.json();
  const r = body.results?.[0];
  if (r?.error) throw new Error(`InfluxQL : ${r.error}`);
  const s = r?.series?.[0];
  if (!s) return [];
  return s.values.map((row) => Object.fromEntries(s.columns.map((c, i) => [c, row[i]])));
}

const round = (x) => (x == null ? null : Math.round(x * 10) / 10);

export const handler = async (event) => {
  const path = event.rawPath || '/';
  if (event.requestContext?.http?.method !== 'GET') return fail(405, 'METHOD_NOT_ALLOWED', 'Seule la méthode GET est acceptée.');
  if (path !== '/history') return fail(404, 'NOT_FOUND', 'Route inconnue. Utiliser GET /history.');

  const qs = event.queryStringParameters || {};
  const range = qs.range ?? '24h';
  const deviceId = qs.deviceId ?? 'esp32-01';
  const points = qs.points === undefined ? POINTS_DEFAULT : Number(qs.points);

  if (!(range in RANGES)) return fail(400, 'INVALID_RANGE', `range doit valoir ${Object.keys(RANGES).join(', ')}.`);
  if (!DEVICES.has(deviceId)) return fail(400, 'INVALID_DEVICE', 'deviceId inconnu.');
  if (!Number.isInteger(points) || points < POINTS_MIN || points > POINTS_MAX) {
    return fail(400, 'INVALID_POINTS', `points doit être un entier entre ${POINTS_MIN} et ${POINTS_MAX}.`);
  }

  const rangeS = RANGES[range];
  const stepS = Math.max(STEP_MIN_S, Math.ceil(rangeS / points));
  const where = `"deviceId" = '${deviceId}' AND time >= now() - ${rangeS}s`;

  try {
    const [stats, alerts, last] = await Promise.all([
      influxql(`SELECT MEAN("lux") AS lux, MIN("lux") AS min, MAX("lux") AS max FROM "luminosite" WHERE ${where} GROUP BY time(${stepS}s) fill(none)`),
      influxql(`SELECT COUNT("lux") AS n FROM "luminosite" WHERE ${where} AND "alertActive" = true GROUP BY time(${stepS}s) fill(none)`),
      influxql(`SELECT LAST("lux") AS lux, "alertActive" FROM "luminosite" WHERE ${where}`),
    ]);

    const alertBuckets = new Set(alerts.filter((a) => a.n > 0).map((a) => a.time));
    const pts = stats
      .filter((p) => p.lux != null)
      .map((p) => ({ t: p.time, lux: round(p.lux), min: round(p.min), max: round(p.max), alert: alertBuckets.has(p.time) }))
      .slice(-points);

    const to = Date.now();
    return json(200, {
      deviceId,
      range,
      from: new Date(to - rangeS * 1000).toISOString(),
      to: new Date(to).toISOString(),
      stepSeconds: stepS,
      unit: 'lux',
      count: pts.length,
      last: last[0] ? { t: last[0].time, lux: round(last[0].lux), alertActive: last[0].alertActive === true } : null,
      points: pts,
    });
  } catch (err) {
    console.error('Erreur InfluxDB :', err.message);
    return fail(502, 'INFLUX_UNAVAILABLE', "L'historique est momentanément indisponible.");
  }
};
