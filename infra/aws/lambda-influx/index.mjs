// Lambda : règle AWS IoT -> InfluxDB Cloud (API v2 /api/v2/write)
// Entrée (règle IoT) : { "lux": 125.5, "alertActive": false, "receivedAt": 1733990400000, "deviceId": "esp32-01" }
// Sortie InfluxDB    : luminosite,deviceId=esp32-01 lux=125.5,alertActive=false 1733990400000
//
// Variables d'environnement (configurées dans la console Lambda, JAMAIS dans Git) :
//   INFLUX_URL    ex. https://eu-central-1-1.aws.cloud2.influxdata.com
//   INFLUX_ORG    ex. projet-domotique
//   INFLUX_BUCKET ex. domotique
//   INFLUX_TOKEN  token en écriture seule sur le bucket

const { INFLUX_URL, INFLUX_ORG, INFLUX_BUCKET, INFLUX_TOKEN } = process.env;

// Échappement des valeurs de tag (line protocol) : virgule, espace, signe égal
const escapeTag = (s) => String(s).replace(/[,= ]/g, (c) => "\\" + c);

export const handler = async (event) => {
  const { lux, alertActive, receivedAt } = event;
  const deviceId = event.deviceId || "esp32-01";

  // Validation selon CONTRAT_MQTT §4.3 : un message invalide est journalisé puis ignoré
  if (typeof lux !== "number" || !Number.isFinite(lux) || lux < 0 ||
      typeof alertActive !== "boolean" ||
      typeof receivedAt !== "number") {
    console.error("Message ignoré (format invalide) :", JSON.stringify(event));
    return { ignored: true };
  }

  // lux sans suffixe "i" => champ flottant, même si la valeur est entière (ex. 38)
  const line = `luminosite,deviceId=${escapeTag(deviceId)} lux=${lux},alertActive=${alertActive} ${Math.trunc(receivedAt)}`;

  const url = `${INFLUX_URL.replace(/\/+$/, "")}/api/v2/write` +
    `?org=${encodeURIComponent(INFLUX_ORG)}` +
    `&bucket=${encodeURIComponent(INFLUX_BUCKET)}` +
    `&precision=ms`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Token ${INFLUX_TOKEN}`,
      "Content-Type": "text/plain; charset=utf-8",
    },
    body: line,
  });

  if (!res.ok) {
    // Une erreur levée fait échouer l'invocation : AWS la journalise et retente
    throw new Error(`InfluxDB ${res.status} : ${await res.text()}`);
  }

  console.log("Écrit :", line);
  return { written: line };
};
