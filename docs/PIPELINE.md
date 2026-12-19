# Pipeline de données et chemins d'authentification

Chaque flèche indique **protocole · authentification · port**. Aucun flux n'est en clair :
voir la preuve dans [tests/transit/RESULTATS.md](../tests/transit/RESULTATS.md).

## Chemin des mesures : ESP32 → InfluxDB

```mermaid
flowchart LR
    ESP["ESP32 Wokwi<br/>client ID esp32-01"]
    IOT["AWS IoT Core<br/>eu-west-1"]
    RULE["Règle IoT<br/>domotique_luminosite_influx"]
    LAMBDA["Lambda<br/>domotique-influx-writer"]
    INFLUX[("InfluxDB Cloud<br/>bucket domotique<br/>rétention 30 j")]
    CW[("CloudWatch Logs<br/>AWSIotLogsV2")]

    ESP -- "MQTT sur TLS 1.2+<br/>mTLS : certificat X.509 + Amazon Root CA 1<br/>port 8883" --> IOT
    IOT -- "SQL sur capteur/luminosite<br/>interne AWS" --> RULE
    RULE -- "Invocation asynchrone<br/>policy basée sur la ressource (lambda:InvokeFunction)<br/>interne AWS" --> LAMBDA
    LAMBDA -- "HTTPS /api/v2/write<br/>token d'API en écriture seule<br/>port 443" --> INFLUX
    IOT -. "journaux du broker<br/>rôle IAM iot-logs-cloudwatch" .-> CW
```

## Chemin des commandes : application ↔ ESP32

```mermaid
flowchart LR
    APP["Application Expo Go<br/>client ID domotique-mobile-*"]
    UP["Cognito User Pool<br/>eu-west-1_Etu30lQGK"]
    IP["Cognito Identity Pool<br/>rôle authentifié"]
    IOT["AWS IoT Core<br/>eu-west-1"]
    ESP["ESP32 Wokwi<br/>esp32-01"]

    APP -- "1. HTTPS · USER_PASSWORD_AUTH<br/>identifiant + mot de passe · port 443" --> UP
    UP -- "jeton d'identité JWT" --> APP
    APP -- "2. HTTPS · jeton d'identité JWT<br/>GetId / GetCredentialsForIdentity · port 443" --> IP
    IP -- "identifiants AWS temporaires<br/>(rôle IAM + policy IoT)" --> APP
    APP -- "3. MQTT sur WebSocket TLS (WSS)<br/>URL signée SigV4 · port 443<br/>publie led/1|2/set, config/set" --> IOT
    IOT -- "MQTT sur TLS · mTLS · port 8883<br/>led/*/set, config/set" --> ESP
    ESP -- "MQTT sur TLS · mTLS · port 8883<br/>led/*/state, capteur, alertes, status" --> IOT
    IOT -- "WSS · port 443<br/>6 topics d'état" --> APP
```

## Contrôles appliqués par le broker

| Identité | Authentification | Ce que la policy autorise | Preuve des refus |
|---|---|---|---|
| ESP32 `esp32-01` | certificat X.509 (mTLS) | publier les états, recevoir les commandes | cas c, d, e de [tests/pentest/RESULTATS.md](../tests/pentest/RESULTATS.md) |
| Application | Cognito, puis SigV4 avec des identifiants temporaires | publier les commandes, recevoir les états | cas a, b, e de [tests/pentest/RESULTATS.md](../tests/pentest/RESULTATS.md) |
| Lambda | rôle IAM d'exécution, token InfluxDB | écrire dans le bucket `domotique` | token en écriture seule |
