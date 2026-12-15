# Correctif Capteurs et alertes — mobile Expo Go

Source : archive `mobile-capteurs-alertes-v1.zip` transmise par l'utilisateur.

## Fichiers modifiés
- `src/mqtt/mqtt-context.tsx` : publication de `config/set` QoS 1, sans RETAIN ; confirmation sur `config/state`, délai d'attente 10 s, échec explicite, gestion du contexte utilisateur et des déconnexions. L'alerte conserve la date de réception locale.
- `src/app/explore.tsx` : interface capteur, fraîcheur de la mesure (15 s), alertes, édition et confirmation du seuil de luminosité.

Aucune modification de Cognito, des scénarios, des LED ou des dépendances.

## Installer (PowerShell à la racine du dépôt)

```powershell
Expand-Archive -Path "$env:USERPROFILE\Downloads\patch-capteurs-alertes-v1.zip" -DestinationPath ".\mobile" -Force
cd mobile
npx expo start -c
```

## Tests sur Expo Go
1. Démarrer Wokwi et se connecter avec Cognito.
2. Ouvrir Capteurs : la valeur en lux est reçue et marquée « EN DIRECT ».
3. Modifier le seuil à `200` lux, appuyer sur Enregistrer. Le bouton attend `/config/state` puis la valeur « confirmée » passe à `200`.
4. Sur Wokwi, faire descendre la luminosité sous le seuil : l'alerte devient active, et la dernière transition s'affiche. Remonter au-dessus du seuil + hystérésis : retour à la normale.
5. Arrêter Wokwi : la mesure doit apparaître « ANCIENNE » et le réglage de seuil doit devenir indisponible.
6. Relancer Wokwi : le seuil repasse éventuellement à la valeur de démarrage (100 lux) selon le firmware ; l'application doit reprendre la nouvelle valeur confirmée.
7. Vérifier que les deux LED et les scénarios fonctionnent toujours.

## Limites
- Les alertes sont affichées **dans l'application**, sans notification système lorsque l'application est fermée.
- Le seuil est conservé sur l'ESP32 simulé uniquement selon le comportement du firmware : pas de persistance garantie au redémarrage.
- L'historique et les graphiques InfluxDB font partie d'une étape séparée.
- Une confirmation `config/state` ne comporte pas de requestId. Elle est associée à la commande en cours par la valeur confirmée. Ne pas modifier le seuil simultanément depuis plusieurs clients pendant les tests.
