# Historique InfluxDB

Objectif V1 : stocker les messages `domotique/v1/esp32-01/capteur/luminosite` (CONTRAT_MQTT §7).

## Architecture retenue

```
ESP32 (Wokwi) → AWS IoT Core → Règle IoT → Lambda → InfluxDB Cloud (offre gratuite)
                               + timestamp()         API HTTP /api/v2/write
```

Pourquoi une Lambda plutôt qu'une action directe :
- L'action native AWS IoT → InfluxDB (août 2026) vise Amazon Timestream for InfluxDB (payant) ou des instances auto-hébergées ; sa compatibilité avec InfluxDB Cloud gratuit n'est pas garantie.
- L'action HTTP d'une règle IoT exige une confirmation de destination qu'InfluxDB Cloud ne sait pas fournir.
- La Lambda reste dans l'offre gratuite AWS et écrit dans n'importe quel InfluxDB v2/v3 via HTTP.

## InfluxDB Cloud

| Élément | Valeur |
|---|---|
| Offre | Free (rétention 30 jours) |
| URL | `https://eu-central-1-1.aws.cloud2.influxdata.com` |
| Organisation | `projet-domotique` |
| Bucket | `domotique` (rétention 30 jours) |
| Token | `lambda-aws-iot-write-domotique` : **écriture seule** sur `domotique` ; stocké uniquement dans les variables d'environnement de la Lambda, jamais dans Git |
| Token de lecture | `lambda-history-read-domotique` : **lecture seule** sur `domotique` ; uniquement dans les variables d'environnement de la Lambda `domotique-history-reader` |
| Mapping InfluxQL (DBRP) | base `domotique`, politique `autogen` (par défaut) → bucket `domotique` ; créé le 16/12/2026 avec un token temporaire supprimé ensuite. Sans lui, InfluxQL répond `database not found`. |

## Schéma des données

```
luminosite,deviceId=esp32-01 lux=125.5,alertActive=false 1797097842548
```

| Nom | Type InfluxDB | Origine |
|---|---|---|
| measurement `luminosite` | — | fixe |
| tag `deviceId` | string | `topic(3)` dans la règle IoT |
| field `lux` | double | payload ESP32 |
| field `alertActive` | boolean | payload ESP32 |
| time | ms UTC | `timestamp()` dans la règle IoT (instant de traitement AWS) |

## AWS

### Lambda `domotique-influx-writer` (eu-west-1)
- Code : [`infra/aws/lambda-influx/index.mjs`](../aws/lambda-influx/index.mjs)
- Exécution Node.js 26.x, ARM64, 128 Mo, délai 10 s, rôle d'exécution de base (CloudWatch Logs uniquement).
- Variables d'environnement : `INFLUX_URL`, `INFLUX_ORG`, `INFLUX_BUCKET`, `INFLUX_TOKEN`.
- Un message au format invalide est journalisé et ignoré ; une erreur InfluxDB fait échouer l'invocation (journalisée, retentée par AWS).

### Règle IoT `domotique_luminosite_influx`
- SQL version `2016-03-23` :
  ```sql
  SELECT lux, alertActive, timestamp() AS receivedAt, topic(3) AS deviceId
  FROM 'domotique/v1/esp32-01/capteur/luminosite'
  ```
- Action : Lambda `domotique-influx-writer`.

## Vérification

Data Explorer InfluxDB, bucket `domotique` :
```sql
SELECT * FROM luminosite WHERE time >= now() - interval '15 minutes'
```
Résultat attendu : une ligne toutes les 5 s environ pendant que la simulation Wokwi tourne.

Validé le 2026-12-12 : mesures Wokwi reçues dans InfluxDB (dont `lux=38, alertActive=true`), types conformes au tableau ci-dessus.

## Lecture par l'application

API `domotique-history-reader` (Lambda Function URL, auth `AWS_IAM`) : voir [docs/HISTORIQUE_API.md](../../docs/HISTORIQUE_API.md).

## Points restants
- La rétention de 30 jours est celle de l'offre gratuite : exporter (CSV) les données utiles avant la démonstration si elles datent de plus d'un mois.
- Changements d'état des LED non historisés en V1 (hors périmètre du contrat §7).
