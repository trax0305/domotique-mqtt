# Scénario de validation de la première intégration

- [x] AWS IoT Core est configuré dans la bonne région avec budget/alertes de coût. *(15/12/2026 : région eu-west-1 ; budgets « zéro dépense » actifs, état Sain, dépenses réelles 0,00 $)*
- [x] Wokwi se connecte à AWS via MQTT/TLS.
- [x] AWS MQTT Test Client reçoit un `/status` online. *(15/12/2026 : `{"online":true}` reçu dès l'abonnement exact, message retenu)*
- [x] Un message `/led/1/set` envoyé par AWS change LED 1 dans Wokwi. *(15/12/2026 : `test-001` rouge 70 % reçu `[RX]`, LED 1 rouge)*
- [x] `/led/1/state` est bien publié après l'application. *(15/12/2026 : `[TX]` avec `"requestId":"test-001"` et les valeurs appliquées)*
- [x] LED 2 reste inchangée si seule LED 1 est commandée. *(15/12/2026 : LED 2 éteinte, aucun nouveau `led/2/state`)*
- [x] Un nouvel abonné exact à `/led/1/state` reçoit le dernier état retenu. *(15/12/2026 : état reçu dès l'abonnement, sans republication)*
- [x] Les mesures de luminosité arrivent régulièrement.
- [x] Le changement de seuil génère et résout une alerte. *(15/12/2026, lux ≈ 500 : `config/set` 600 → `config/state` 600 + alerte `active:true` ; `config/set` 100 → `config/state` 100 + alerte `active:false`)*
- [x] Aucune commande `/set` n'est retenue par le broker (T04). *(15/12/2026 : abonnement exact à `led/1/set`, aucun message reçu)*
- [x] Un arrêt inattendu de l'ESP32 publie `status` offline via le LWT (T08). *(15/12/2026 : Stop Wokwi à 10:00:00, `{"online":false}` reçu à 10:02:06, soit 126 s ; keepalive 60 s → détection théorique ≥ 90 s)*
- [x] À la reconnexion, l'ESP32 republie `status` online et l'état réel des LED. *(15/12/2026 : `{"online":true}` à 10:05:18, puis `led/1/state`, `led/2/state` (éteintes, sans `requestId`) et `config/state`)*
- [x] Expo Go se connecte avec une authentification temporaire et pilote LED 1. *(15/12/2026 : connexion Cognito + identifiants temporaires, MQTT/WSS ; `led/1/set` `#FF5555` on reçu par l'ESP32 et confirmé par `led/1/state` avec le même `requestId`)*
- [x] Une règle AWS historise les mesures dans la destination Influx choisie.
- [x] Le scénario « Cinéma » pilote les deux LED. *(15/12/2026 : scénarios testés en commun depuis l'app d'Alec avec Wokwi)*
- [ ] L'application gère un ESP32 hors ligne et évite d'afficher un état retenu comme nécessairement actuel.
- [ ] Les secrets, certificats et tokens sont absents du dépôt.
