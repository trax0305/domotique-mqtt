# Dossier sécurité — Domotique MQTT

Périmètre : un ESP32 simulé sur Wokwi (`esp32-01`, 2 LED RGB + capteur de luminosité), une application Expo Go, AWS IoT Core (eu-west-1) comme broker, une Lambda et InfluxDB Cloud pour l'historique. Topics et formats : [CONTRAT_MQTT.txt](CONTRAT_MQTT.txt).

Preuves citées : captures conservées hors dépôt (dossier local `captures/`, non versionné), journaux AWS IoT (`AWSIotLogsV2`) et résultats de [TESTS.md](TESTS.md).

## 1. Les identités

Chaque acteur a sa propre identité, son propre moyen d'authentification et ses propres droits. Aucune identité n'est partagée.

| # | Identité | Authentification | Droits (résumé) | Où sont définis les droits |
|---|---|---|---|---|
| 1 | **Objet** `esp32-01` | Certificat X.509 + clé privée (TLS mutuel) | Publier ses états, mesures, alertes, statut ; recevoir ses commandes | Policy IoT [`policy.json`](../infra/aws/policy.json) attachée au certificat |
| 2 | **Utilisateur de l'app** | Compte Cognito (User Pool) → identifiants AWS **temporaires** (Identity Pool) | Publier les commandes ; recevoir états, mesures, alertes, statut | Policy IoT [`policy-mobile.json`](../infra/aws/policy-mobile.json) attachée à l'identité Cognito **et** politique IAM du rôle authentifié |
| 3 | **Service back-end** : Lambda `domotique-influx-writer` | Rôle d'exécution IAM ; token InfluxDB | Écrire ses journaux CloudWatch ; **écrire seulement** dans le bucket `domotique` | Rôle IAM de base ; token InfluxDB « Write » limité au bucket |
| 4 | **Administrateur** (binôme) | Compte console AWS ; compte InfluxDB Cloud | Configuration de l'infrastructure | Compte AWS |

Services internes d'AWS : la règle IoT `domotique_luminosite_influx` appelle la Lambda grâce à une autorisation basée sur la ressource (ajoutée par la console) ; AWS IoT écrit ses journaux avec le rôle `iot-logs-cloudwatch`.

**App ≠ device** — preuve : dans les journaux du broker, `esp32-01` et `domotique-mobile-mxokfnd2-…` se connectent séparément, chacun avec `status = Success`, et s'abonnent à des topics différents.

![Journaux du broker AWS IoT : connexions et abonnements distincts de l'ESP32 et de l'application](preuves/logs-broker-esp32-et-app.png)

*Figure 1 — CloudWatch Logs Insights, groupe `AWSIotLogsV2` : `esp32-01` s'abonne aux topics `/set`, l'application `domotique-mobile-…` aux topics d'état.*

## 2. Le transport

| Liaison | Protocole | Authentification | Remarques |
|---|---|---|---|
| ESP32 → AWS IoT Core | MQTT sur **TLS**, port 8883 | **Mutuelle** : l'ESP32 vérifie le serveur avec Amazon Root CA 1, AWS vérifie le certificat de l'ESP32 | Horloge synchronisée par NTP avant la connexion, nécessaire pour valider les dates des certificats |
| App → Cognito | HTTPS | Identifiant + mot de passe (flux `USER_PASSWORD_AUTH`) | Le mot de passe transite chiffré par TLS jusqu'à Cognito |
| App → AWS IoT Core | MQTT sur **WebSocket sécurisé** (WSS), port 443 | Requête signée **SigV4** avec des identifiants temporaires | Aucune clé AWS permanente dans l'application |
| AWS IoT → Lambda | Interne AWS | Autorisation basée sur la ressource | — |
| Lambda → InfluxDB Cloud | HTTPS | Token d'API (en-tête `Authorization`) | Token en écriture seule |

Aucune liaison ne circule en clair.

**Preuve du transit** : voir [tests/transit/RESULTATS.md](../tests/transit/RESULTATS.md). Les ports 1883 et 80 ne répondent pas ; les ports 8883 et 443 négocient TLS 1.3 avec une chaîne vérifiée jusqu'à Amazon Root CA 1, et le port 8883 exige un certificat client. Schéma des flux : [PIPELINE.md](PIPELINE.md).

## 3. Les autorisations (moindre privilège)

Les policies n'utilisent **aucun caractère générique ouvert** (`iot:*`, `#`) : chaque topic est nommé.

| Action | ESP32 (`policy.json`) | App (`policy-mobile.json`) |
|---|---|---|
| Se connecter | client ID `esp32-01` uniquement | client IDs `domotique-mobile-*` uniquement |
| Publier | `led/*/state`, `capteur/luminosite`, `alertes`, `config/state`, `status` (+ RETAIN) | `led/1/set`, `led/2/set`, `config/set` — **sans** RETAIN |
| S'abonner / recevoir | `led/*/set`, `config/set` | les 6 topics d'état, exacts |

Conséquences vérifiables :
- l'app ne peut pas publier un faux état (`/state`) ni un faux statut ;
- l'ESP32 ne peut pas se donner d'ordre (`/set`) ;
- un téléphone volé ne donne accès qu'à ces topics, pendant la durée de validité des identifiants temporaires ;
- aucune commande n'est retenue par le broker (test D : abonnement à `led/1/set`, aucun message reçu).

**Pentest des policies** : voir [tests/pentest/RESULTATS.md](../tests/pentest/RESULTATS.md). Ce sont des scripts reproductibles qui tentent les actions interdites (certificat révoqué, publication de commande par l'ESP32, abonnement à `#` ou à un autre objet, faux état publié par l'application, usurpation du client ID `esp32-01`). Chaque refus est confronté à un témoin autorisé.

## 4. Les secrets

| Secret | Où il est stocké | Jamais dans |
|---|---|---|
| Clé privée et certificat de l'ESP32 | `secrets.h` dans le projet Wokwi **privé** ; copie locale hors dépôt | Git (`secrets.h`, `*.key`, `*.pem`, `*.crt` dans `.gitignore`) |
| Mots de passe des comptes Cognito | Cognito (stockés hachés, illisibles même pour l'administrateur) | Code, dépôt, documents |
| Identifiants AWS de l'app | **Aucun stocké** : obtenus à la connexion, temporaires | — |
| Token InfluxDB | Variable d'environnement de la Lambda (chiffrée au repos par AWS) | Git, conversations |
| Identifiants d'administration | Gestionnaire de mots de passe de chaque membre | — |

Valeurs **publiques** et donc présentes dans le dépôt : région, endpoint IoT, ID du User Pool, ID du client d'application, ID de l'Identity Pool. Elles ne donnent aucun accès sans un compte valide.

Incident : une clé privée a été commitée le 6/11/2026, puis révoquée — voir la [section Incident](#incident--clé-privée-de-lesp32-publiée-dans-git).

## 5. Lab vs prod

| Sujet | Dans ce projet (lab) | En production |
|---|---|---|
| Objet | ESP32 simulé ; clé privée en clair dans `secrets.h` | Clé générée et stockée dans un élément sécurisé (ATECC608, Flash chiffrée + Secure Boot), jamais exportée |
| Provisionnement | Certificat créé à la main dans la console | Provisionnement automatique en usine (*fleet provisioning*), un certificat unique par objet |
| Certificats actifs | 1 seul certificat actif dans le compte (`5b5d926b…`, attaché à `esp32-01`, seul utilisé par Wokwi d'après les journaux de connexion) ; `24ec4571…` (fuite) et `a4cc1c34…` (26/11, sans objet mais portant `esp32-01-policy`, inutilisé) révoqués le 15/12/2026 | Un seul certificat actif par objet, rotation planifiée, audit automatique (AWS IoT Device Defender) |
| Connexion utilisateur | `USER_PASSWORD_AUTH` (mot de passe envoyé chiffré par TLS) | **SRP** (`USER_SRP_AUTH`) : le mot de passe ne quitte pas le téléphone ; MFA |
| Comptes | Créés par l'administrateur, mot de passe défini en CloudShell | Inscription en libre-service avec vérification de l'e-mail ; écran de changement de mot de passe dans l'app |
| Attachement de la policy IoT | Manuel, par identité (CloudShell) | Automatique (Lambda déclenchée à la première connexion) |
| Token InfluxDB | Variable d'environnement | AWS Secrets Manager avec rotation |
| Secrets dans Git | Incident documenté, historique conservé | Scan automatique (gitleaks) bloquant chaque push |
| Mises à jour du firmware | Copier-coller dans Wokwi | OTA signée (AWS IoT Jobs) |
| Robustesse réseau | Boucle WiFi sans délai maximum | Délai maximum + redémarrage automatique |
| Surveillance | Journaux du broker au niveau Info, consultés à la main | Alarmes CloudWatch (échecs de connexion, refus de policy), AWS IoT Device Defender |
| Administration | Console avec un compte personnel | Comptes IAM nominatifs avec MFA, compte root inutilisé |

## 6. Référentiels

### ETSI EN 303 645 (cybersécurité des objets connectés grand public)

| Disposition | Situation du projet |
|---|---|
| 5.1 Pas de mot de passe par défaut universel | ✅ L'objet s'authentifie par certificat unique ; chaque utilisateur a son propre compte |
| 5.2 Gestion des vulnérabilités signalées | ❌ Pas de politique de divulgation (hors périmètre d'un projet de cours) |
| 5.3 Mise à jour du logiciel | ⚠️ Manuelle (Wokwi) ; OTA prévue en production |
| 5.4 Stockage sûr des paramètres de sécurité | ⚠️ Clé en clair dans `secrets.h` (limite du simulateur) ; incident traité par révocation |
| 5.5 Communications sécurisées | ✅ TLS mutuel (ESP32), WSS + SigV4 (app), HTTPS (Lambda) |
| 5.6 Surface d'attaque réduite | ✅ Policies sans caractère générique, client IDs imposés, token en écriture seule |
| 5.8 Protection des données personnelles | ✅ Chiffrement en transit, accès authentifié, données hébergées dans l'UE |
| 5.9 Résilience aux coupures | ✅ LWT (`status` offline mesuré à 126 s), états retenus, republication à la reconnexion |
| 5.10 Exploitation de la télémétrie | ✅ Journaux du broker (connexions, abonnements, refus) et de la Lambda |
| 5.11 Suppression des données utilisateur | ⚠️ Possible par l'administrateur (suppression du compte Cognito ; données InfluxDB effacées après 30 jours) ; pas encore depuis l'app |
| 5.13 Validation des entrées | ✅ L'ESP32 rejette un JSON invalide ou un `requestId` manquant ; la Lambda ignore une mesure mal formée |

![Message LWT offline reçu après l'arrêt de la simulation](preuves/lwt-offline.png)

*Figure 2 — Disposition 5.9 : simulation arrêtée à 10:00:00, le broker publie le LWT `{"online": false}` à 10:02:06.*

### RGPD

| Point | Situation |
|---|---|
| Données personnelles traitées | Adresse e-mail des comptes Cognito. La luminosité d'une pièce peut indirectement révéler une présence : elle est traitée comme donnée personnelle. |
| Minimisation | Seules `lux`, `alertActive`, l'identifiant de l'objet et l'horodatage sont stockés ; aucune donnée de localisation ni d'identité dans les mesures |
| Durée de conservation | **30 jours** partout : InfluxDB (rétention du bucket, vérifiée : écriture d'un point ancien refusée), journaux du broker (1 mois), journaux de la Lambda (1 mois) |
| Localisation | Union européenne : AWS eu-west-1 (Irlande), InfluxDB Cloud eu-central-1 (Francfort) |
| Sécurité | Voir sections 2 à 4 |
| Droits des personnes | Suppression du compte et des données possible sur demande ; une fonction de suppression dans l'app est une amélioration à prévoir |

## 7. Coûts

Budget AWS « zéro dépense » actif (`domotique-zero-depense`), dépenses réelles : **0,00 $** au 15/12/2026. Toute l'infrastructure reste dans l'offre gratuite.

![Budget AWS zéro dépense, état sain, 0,00 $](preuves/budget-zero-depense.png)

*Figure 3 — AWS Budgets : budget `domotique-zero-depense` à l'état « Sain », montant réel 0,00 $.*

## Incident : clé privée de l'ESP32 publiée dans Git

### Résumé

| | |
|---|---|
| Nature | Clé privée RSA du certificat X.509 de l'objet `esp32-01` commitée dans le dépôt |
| Exposition | 6 novembre 2026 → révocation le 12 décembre 2026 |
| Gravité | Élevée : avec cette clé, un tiers ayant accès au dépôt pouvait se connecter à AWS IoT Core en se faisant passer pour `esp32-01` (publier de fausses mesures, alertes ou états, recevoir les commandes des LED) |
| Statut | **Clos** : certificat remplacé puis révoqué ; la clé exposée ne permet plus aucune connexion |

### Chronologie

| Date (heure de Paris) | Événement |
|---|---|
| 06/11/2026 12:19 | Création du certificat de l'ESP32 dans AWS IoT Core (ID `24ec4571198c…`) |
| 06/11/2026 13:16 | Commit `9c1de83` (PoC Wokwi ↔ AWS) : le fichier `firmware/wokwi/secrets.example.h` contient les vraies valeurs, dont la clé privée |
| 06/11/2026 | Fusion dans `main` via la PR #1 (`e2a546d`) |
| 06/11/2026 14:45 | Commit `b06dd89` : fichier supprimé du dépôt. La clé reste lisible dans l'historique |
| 12/12/2026 | **Détection** lors d'une revue du dépôt (recherche de `PRIVATE KEY` dans tout l'historique Git) |
| 12/12/2026 | Identification du certificat concerné : empreinte SHA-256 calculée depuis l'historique = ID AWS `24ec4571198ccc409f7cd4a5f460e3f1219e1421bfa8fef695428f8993494adc` |
| 12/12/2026 18:10 | Création d'un nouveau certificat, attaché à l'objet `esp32-01` et à sa policy ; installation dans Wokwi |
| 12/12/2026 | Désactivation de l'ancien certificat, test de connexion Wokwi réussi avec le nouveau, puis **révocation** de l'ancien |

### Cause

Le fichier `secrets.example.h` devait servir de modèle avec des valeurs factices (`xxxx`). Les vraies valeurs y ont été collées. Le `.gitignore` excluait bien `secrets.h`, mais pas `secrets.example.h` : le fichier a donc été versionné normalement.

### Où la clé reste visible

La clé apparaît dans 4 commits du dépôt GitHub — ajout (`9c1de83`, `e2a546d`) et suppression (`b06dd89`, `9451414`) — ainsi que dans les onglets « Files changed » des PR #1 et #2.

### Décision : historique conservé

L'historique Git n'a pas été réécrit, par décision commune du binôme :
- la clé est **révoquée** : elle est inutilisable, AWS IoT refuse toute connexion avec ce certificat ;
- une réécriture impose un *force push* sur un dépôt partagé et la resynchronisation de chaque copie locale ;
- même après réécriture, GitHub conserve les références des pull requests : seul GitHub Support ou un nouveau dépôt les supprime.

En production, la réponse serait la même dans l'ordre (révoquer d'abord), mais on purgerait aussi l'historique, car une clé exposée peut révéler d'autres informations et un audit externe la signalerait.

### Preuves

- Capture AWS IoT Core → Certificats → détails : ID `24ec4571198ccc409f7cd4a5f460e3f1219e1421bfa8fef695428f8993494adc`, statut **Révoqué**. Cet ID est identique à l'empreinte SHA-256 calculée depuis le certificat présent dans l'historique Git : c'est bien le certificat exposé qui est révoqué.

  ![Certificat exposé, statut Révoqué](preuves/certificat-fuite-revoque.png)

  *Figure 4 — AWS IoT Core → Certificats : le certificat publié dans Git est révoqué.*
- Capture AWS IoT Core → Sécurité → Certificats : certificat créé le 06/11/2026 **Révoqué**, nouveau certificat du 12/12/2026 **Actif**.
- Journal série Wokwi après la révocation : `MQTT AWS... connecté` avec le nouveau certificat.

### Mesures de prévention

| Mesure | État |
|---|---|
| `secrets.h`, `*.key`, `*.pem`, `*.crt` exclus par `.gitignore` | En place |
| Règle d'équipe : un fichier `*.example.*` ne contient **jamais** de vraie valeur | En place |
| Un seul certificat actif par objet ; tout certificat inutilisé est révoqué | Fait le 15/12/2026 : le certificat `a4cc1c34…` (créé le 26/11, attaché à aucun objet, aucune connexion journalisée) a été désactivé, détaché de `esp32-01-policy` puis révoqué ; il reste un seul certificat actif (`5b5d926b…`) |
| Scan automatique des secrets (p. ex. gitleaks dans une GitHub Action) sur chaque push et pull request | Proposé |

### Ce que l'incident a montré

- `.gitignore` ne protège que les noms de fichiers prévus : un secret collé ailleurs passe.
- Supprimer un fichier ne l'efface pas de Git : un secret commité doit être considéré comme **compromis**, d'où la révocation.
- Le remplacement **avant** révocation (nouveau certificat → test → désactivation → révocation) a permis de traiter l'incident sans interruption du service.
