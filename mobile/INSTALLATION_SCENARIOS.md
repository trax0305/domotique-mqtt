# Scénarios MQTT — correctif V1 — 15 décembre 2026

## Contenu

Le ZIP remplace uniquement :
- `src/mqtt/mqtt-context.tsx` (commande de scénarios + attente de confirmations sur les deux LED)
- `src/components/app-tabs.tsx` et `src/components/app-tabs.web.tsx` (troisième onglet)

Le ZIP ajoute uniquement :
- `src/app/scenes.tsx` (écran et éditeur de scénarios)
- `src/scenes/scenes.ts` (types, presets, validation)
- `src/scenes/storage.ts` (persistance locale par Cognito Identity ID)
- `assets/images/tabIcons/scenes.png` (icône et variantes @2x/@3x)

Il ne modifie ni Cognito, ni la signature SigV4, ni le firmware, ni les certificats, ni les secrets locaux.

## Installation depuis PowerShell

Après s'être assuré d'être dans `feature/mobile` et d'avoir un `git status` propre :

```powershell
cd "$env:USERPROFILE\Documents\domotique-mqtt-propre"
Expand-Archive -Path "$env:USERPROFILE\Downloads\patch-scenarios-mqtt-v1.zip" -DestinationPath ".\mobile" -Force
cd mobile
npx expo install @react-native-async-storage/async-storage
npx expo start -c
```

La dépendance AsyncStorage est fournie dans Expo Go pour le SDK 58. L'installation avec `expo install` doit choisir une version compatible et actualise automatiquement `package.json` et `package-lock.json`. Ne pas lancer `npm audit fix --force`.

## Test de bout en bout

1. Démarrer Wokwi puis se connecter sur Expo Go avec Cognito.
2. Vérifier les états des deux LED et leur disponibilité dans l'onglet `Éclairage`.
3. Ouvrir `Scénarios`, appliquer `Cinéma`.
4. Attendre la confirmation des deux LED (10 secondes maximum par LED). Attendu : LED 1 bleu 20 %, LED 2 éteinte. Les confirmations viennent des topics `led/1/state` et `led/2/state`.
5. Tester `Lecture` et `Nuit`.
6. Créer un scénario personnel avec un nom, des couleurs, états ON/OFF et luminosités.
7. L'enregistrer puis fermer / relancer Expo Go : le scénario doit réapparaître après connexion au même compte.
8. Vérifier le bouton `Appliquer`, puis modifier et supprimer ce scénario.
9. Tester le mode hors ligne ou arrêter Wokwi : le bouton `Appliquer` doit être désactivé ; si une seule confirmation arrive, l'application indique un échec partiel sans prétendre que le scénario entier a réussi.

## Limites de la V1

- Les scénarios personnalisés sont stockés localement, sur ce téléphone, pour l'identité Cognito connectée. Ils ne sont pas synchronisés avec AWS ou InfluxDB.
- Les commandes MQTT sont indépendantes : leur application n'est pas atomique ; un échec partiel est possible et aucun retour arrière automatique n'est tenté.
- La connexion MQTT existante (qui fonctionnait avant l'installation) reste responsable des reconnexions et de l'état des LED.
- La couleur et le pourcentage d'une LED éteinte restent enregistrés pour la prochaine activation de cette LED.

## Avant le commit

```powershell
cd "$env:USERPROFILE\Documents\domotique-mqtt-propre"
git status
git check-ignore mobile/.env
git diff --check
git add mobile/src mobile/assets/images/tabIcons/scenes.png mobile/assets/images/tabIcons/scenes@2x.png mobile/assets/images/tabIcons/scenes@3x.png mobile/package.json mobile/package-lock.json mobile/INSTALLATION_SCENARIOS.md
git diff --cached --name-only
git commit -m "feat(mobile): scenarios MQTT et sauvegarde locale"
git push origin feature/mobile
```

Ne jamais versionner `.env`, les clés ou des fichiers de certificats. En cas d'erreur sur le mobile, ne pas committer avant correction.
