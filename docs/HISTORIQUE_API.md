# Historique de luminosité : bilan InfluxDB et contrat de l'API mobile

> Statut au 16/12/2026. **L'historisation fonctionne et elle est testée.** L'API de lecture
> pour l'application est **déployée et testée** (5 tests sur 5 conformes, voir la section C).
> Le contrat MQTT n'est pas modifié.

## A. État d'avancement

| Élément | État | Preuve |
|---|---|---|
| InfluxDB Cloud créé : organisation `projet-domotique`, bucket `domotique` | ✅ fonctionnel | [infra/influxdb/README.md](../infra/influxdb/README.md) |
| Règle IoT `domotique_luminosite_influx` → Lambda `domotique-influx-writer` → InfluxDB | ✅ fonctionnel et testé (12/12 et 15/12) | captures du graphe et de la table InfluxDB, journaux de la Lambda |
| Horodatage de chaque mesure | ✅ `timestamp()` de la règle IoT (instant de réception par AWS, ms UTC) | schéma dans le README InfluxDB |
| Rétention | ✅ 30 jours, configurée sur le bucket | |
| Relecture et requêtes | ✅ dans l'explorateur de données InfluxDB (SQL) et via l'API de lecture (InfluxQL) ; écran de l'application à développer (Alec) | |
| Documentation dans GitHub | ✅ sur `feature/wokwi-aws` ; ⚠️ **pas encore fusionnée dans `main`** | [PIPELINE.md](PIPELINE.md), README InfluxDB, code de la Lambda |
| API de lecture pour l'application (`domotique-history-reader`) | ✅ déployée en eu-west-1, Function URL en `AWS_IAM`, token de lecture seule, testée le 16/12 | [lambda-history/index.mjs](../infra/aws/lambda-history/index.mjs), [sorties/api-historique.txt](../tests/pentest/sorties/api-historique.txt) |

**L'offre InfluxDB.** InfluxDB Cloud **Serverless** (moteur v3), hébergé par InfluxData sur
AWS `eu-central-1` (Francfort), offre **Free** : **0 €**, rétention limitée à 30 jours et débit
d'écriture et de lecture plafonné, ce qui est largement suffisant ici (une mesure toutes les
5 s environ). Côté AWS, la règle IoT, la Lambda et la Function URL restent dans l'offre
gratuite : budget « zéro dépense », 0,00 $ au 15/12.

## B. Architecture

```
ÉCRITURE (fait)
ESP32 ──MQTT/TLS 8883──► AWS IoT Core ──règle IoT + timestamp()──► Lambda domotique-influx-writer
                                                                       │ HTTPS /api/v2/write
                                                                       ▼  token ÉCRITURE seule
                                                                  InfluxDB Cloud (bucket domotique, 30 j)
LECTURE (déployée)                                                   ▲  token LECTURE seule
                                                                       │ HTTPS /query (InfluxQL)
Expo Go ──Cognito──► identifiants temporaires ──HTTPS signé SigV4──► Lambda Function URL
                                                (auth AWS_IAM)        domotique-history-reader
```

Schéma détaillé : [PIPELINE.md](PIPELINE.md).

### Pourquoi une Lambda Function URL plutôt qu'API Gateway

| | Function URL en `AWS_IAM` (retenu) | API Gateway HTTP + autorisation JWT Cognito |
|---|---|---|
| Authentification | **identifiants temporaires Cognito déjà obtenus** par l'app, signature SigV4 | jeton d'identité (`Authorization: Bearer`) |
| Côté application | réutilise la logique de [aws-iot-signing.ts](../mobile/src/services/aws-iot-signing.ts) (service `lambda` au lieu de `iotdevicegateway`) | plus simple à appeler |
| Requête anonyme | refusée **par AWS avant la Lambda** (403) | refusée par API Gateway (401) |
| Services en plus | aucun | un service API Gateway, une route, un autorisateur |
| Coût | gratuit (Lambda) | gratuit seulement pendant l'offre d'essai |

C'est le **même modèle de sécurité que MQTT** : identité Cognito → rôle IAM authentifié →
droit minimal (ici, appeler une seule fonction). Si la signature côté application pose
problème, le repli est API Gateway avec autorisation JWT, sans rien changer à la Lambda.

## C. Contrat d'intégration mobile (testé le 16/12/2026)

**URL** : `https://ft2bhu5fuv2tychent7jy65nqy0vefjp.lambda-url.eu-west-1.on.aws` (non secrète).

### Résultats du test réel

Script [tests/pentest/api-historique.mjs](../tests/pentest/api-historique.mjs), compte de test Cognito, Wokwi en marche ([sortie](../tests/pentest/sorties/api-historique.txt)) :

| Test | Attendu | Obtenu | Latence | Taille |
|---|---|---|---|---|
| Requête non signée | 403 | **403** | — | — |
| `range=1h`, `points=120` | 200, ≤ 120 points | **200**, 25 points, pas de 30 s | 3 003 ms (démarrage à froid) | 1 942 octets |
| `range=6h` | 200, ≤ 120 points | **200**, 12 points, pas de 3 min | 370 ms | 1 047 octets |
| `range=24h` | 200, ≤ 120 points | **200**, 17 points, pas de 12 min | 307 ms | 1 397 octets |
| `range=30d` | 400 | **400** `INVALID_RANGE` | — | — |

Le nombre de points est faible parce que Wokwi ne tourne que par périodes : les intervalles sans
mesure sont absents. Le **premier appel** après une période d'inactivité prend environ 3 s
(démarrage de la Lambda), les suivants environ 0,3 s : prévoir un indicateur de chargement.

### Requête

```
GET {EXPO_PUBLIC_HISTORY_URL}/history?range=24h&points=120&deviceId=esp32-01
```

| Paramètre | Valeurs | Défaut | Rôle |
|---|---|---|---|
| `range` | `1h`, `6h`, `24h`, `7d` | `24h` | période jusqu'à maintenant |
| `points` | entier de 10 à 300 | `120` | **nombre maximal de points renvoyés** |
| `deviceId` | `esp32-01` | `esp32-01` | objet |

**Limiter les points.** La Lambda regroupe les mesures par intervalle de
`max(10 s, durée ÷ points)` et renvoie la moyenne, le minimum et le maximum de chaque
intervalle. Par exemple : `1h` / 120 → pas de 30 s, `6h` / 120 → 3 min, `24h` / 120 → 12 min.
Le téléphone ne reçoit jamais plus de `points` valeurs, quelle que soit la période.

**Authentification.** La requête est signée en **SigV4** avec les identifiants temporaires de
l'Identity Pool :

- service `lambda`, région `eu-west-1`
- en-têtes signés : `host`, `x-amz-date`, et `x-amz-security-token` (le jeton de session).
  **Contrairement à IoT**, il fait partie de la signature.
- `Authorization: AWS4-HMAC-SHA256 Credential=…, SignedHeaders=host;x-amz-date;x-amz-security-token, Signature=…`
- corps vide, donc le hash du payload est celui de la chaîne vide

### Réponse 200

```json
{
  "deviceId": "esp32-01",
  "range": "24h",
  "from": "2026-12-15T08:27:29.374Z",
  "to": "2026-12-16T08:27:29.374Z",
  "stepSeconds": 720,
  "unit": "lux",
  "count": 2,
  "last": { "t": 1797401500000, "lux": 10, "alertActive": true },
  "points": [
    { "t": 1797400000000, "lux": 499.6, "min": 498, "max": 501, "alert": false },
    { "t": 1797400720000, "lux": 12,    "min": 10,  "max": 14,  "alert": true  }
  ]
}
```

| Champ | Type | Sens |
|---|---|---|
| `t` | nombre (ms epoch UTC) | début de l'intervalle |
| `lux` / `min` / `max` | nombre (0,1 près) | moyenne, minimum et maximum sur l'intervalle |
| `alert` | booléen | au moins une mesure en alerte dans l'intervalle |
| `last` | objet ou `null` | dernière mesure brute de la période |
| `points` | tableau trié par `t` croissant | **vide** s'il n'y a pas de données (Wokwi arrêté) : état « aucune donnée » |

Les intervalles sans mesure sont **absents**, pas mis à zéro : un trou dans la courbe signifie
que l'ESP32 était arrêté.

### Erreurs

| HTTP | Corps | Cause | Conduite côté application |
|---|---|---|---|
| 400 | `{"error":"INVALID_RANGE" \| "INVALID_POINTS" \| "INVALID_DEVICE","message":"…"}` | paramètre hors liste | bug de l'application |
| 403 | `{"Message":"Forbidden"}` (réponse AWS) | signature absente ou invalide, identifiants expirés | renouveler les identifiants Cognito, puis réessayer une fois |
| 404 / 405 | `{"error":"NOT_FOUND" \| "METHOD_NOT_ALLOWED",…}` | mauvaise route ou méthode | bug de l'application |
| 502 | `{"error":"INFLUX_UNAVAILABLE","message":"…"}` | InfluxDB injoignable ou refusé | « Historique indisponible », bouton Réessayer |

### Configuration Expo (valeur non sensible)

```
EXPO_PUBLIC_HISTORY_URL=https://ft2bhu5fuv2tychent7jy65nqy0vefjp.lambda-url.eu-west-1.on.aws
```

C'est le seul ajout. La région, l'Identity Pool et le User Pool sont déjà dans `.env.example`.
**Aucun token InfluxDB, aucune clé ni aucun mot de passe** n'est à mettre dans l'application.

## D. Actions restantes (partie IoT/cloud)

1. ✅ Token InfluxDB **en lecture seule** sur `domotique` (`lambda-history-read-domotique`).
2. ✅ Lambda `domotique-history-reader` déployée en eu-west-1, Function URL en `AWS_IAM`.
3. ✅ Policy [policy-history-read.json](../infra/aws/policy-history-read.json) ajoutée au rôle authentifié de l'Identity Pool (`domotique-history-read`).
4. ✅ Mapping InfluxQL (DBRP) `domotique/autogen` → bucket `domotique`, nécessaire pour les requêtes InfluxQL.
5. ✅ Tests réels conformes (section C).
6. ⏳ Fusionner `feature/wokwi-aws` dans `main` (PR et relecture d'Alec).

**Côté Alec** : ajouter `EXPO_PUBLIC_HISTORY_URL`, une fonction de requête signée SigV4
(service `lambda`), l'écran Historique avec les filtres 1 h / 6 h / 24 h, et la gestion des
états chargement / erreur 403 / erreur 502 / aucune donnée.

## E. Sécurité et GitHub

| Point | État |
|---|---|
| Identités | 4 identités : objet (certificat X.509), utilisateur (Cognito), Lambda (rôle IAM + token), administrateur |
| Autorisations IoT | policies nommées, sans `#` ni `iot:*` ; pentest : 6 tests sur 6 conformes côté certificat, cas Cognito à exécuter ([RESULTATS.md](../tests/pentest/RESULTATS.md)) |
| Certificats | **1 seul actif** (`esp32-01`) ; le certificat exposé et celui du 26/11 sont **révoqués** (15/12) |
| Tokens InfluxDB | écriture seule (Lambda d'écriture), lecture seule (Lambda de lecture) ; uniquement dans les variables d'environnement des Lambdas |
| Secrets dans le dépôt | aucun dans l'arbre actuel. Une clé privée **révoquée** reste dans l'historique (commit `9c1de83`) : décision commune de **ne pas réécrire l'historique**, incident documenté dans [SECURITE.md](SECURITE.md). Aucun nettoyage en cours. |
| Dépendances | firmware : bibliothèques Wokwi ([libraries.txt](../firmware/wokwi/libraries.txt)) ; Lambdas : aucune dépendance (`fetch` natif) ; tests : `mqtt` et AWS SDK v3 (`package-lock.json`) |
| Contrat MQTT | **inchangé**, l'historique passe par HTTPS et non par MQTT |
