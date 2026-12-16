# Blackcoat

Une application web auto-hébergée pour votre bibliothèque musicale : modifier les genres, parcourir les albums et les artistes, écouter de la musique et télécharger de nouvelles pistes. Elle s'appuie sur [Navidrome](https://www.navidrome.org/), qui doit être en cours d'exécution. Windows est le seul système pris en charge.

English: see [README.md](README.md).

## Ce qu'il vous faut

| Élément | Utile pour | Installé par |
|---|---|---|
| Python 3.10+ | L'application elle-même | Vous (étape 1) |
| Navidrome | Tout (la bibliothèque vient de lui) | Vous (étape 1) |
| ffmpeg | Onglet Téléchargements | `setup.bat` (question facultative) ou vous |
| yt-dlp | Onglet Téléchargements | `setup.bat` |
| beets | Identification auto après téléchargement (facultatif) | `setup.bat` (question facultative) |

## 1. Installer les composants

### Python 3.10 ou plus récent

1. Téléchargez-le sur https://www.python.org/downloads/ et lancez l'installateur.
2. Sur le premier écran, cochez **« Add python.exe to PATH »**, puis choisissez Install Now.
3. Vérifiez : ouvrez une nouvelle Invite de commandes et lancez `python --version`. La version doit être 3.10 ou plus. Si le message dit « introuvable », relancez l'installateur, choisissez Modify et activez l'option PATH.

### Navidrome (obligatoire)

1. Téléchargez l'installateur Windows (`.msi`) sur https://github.com/navidrome/navidrome/releases et lancez-le. Il installe Navidrome comme **service Windows** nommé `Navidrome`, démarré automatiquement avec Windows.
2. Ouvrez `navidrome.toml` dans le dossier de données de Navidrome (généralement `C:\ProgramData\Navidrome`) avec le Bloc-notes. Si Windows refuse d'enregistrer, lancez d'abord le Bloc-notes avec « Exécuter en tant qu'administrateur ». Indiquez votre dossier de musique, par exemple :

   ```
   MusicFolder = "D:\\Music"
   ```

   Gardez les barres obliques inverses doublées.
3. **Redémarrez le service Navidrome** pour que le changement soit pris en compte (voir « Redémarrer le service Navidrome » ci-dessous).
4. Ouvrez http://localhost:4533, créez l'utilisateur administrateur et attendez la fin du premier balayage (la page de la bibliothèque se remplit).
5. Notez le chemin complet de `navidrome.db` dans ce même dossier (généralement `C:\ProgramData\Navidrome\navidrome.db`). Blackcoat le demande.

### Redémarrer le service Navidrome

À faire après chaque modification de `navidrome.toml`. Choisissez une méthode.

**Avec la fenêtre Services (sans rien taper)**
1. Appuyez sur `Win + R`, tapez `services.msc`, puis Entrée.
2. Repérez **Navidrome** dans la liste (triée par nom).
3. Faites un clic droit dessus et choisissez **Redémarrer**. Attendez que la colonne État affiche « En cours d'exécution ».

**Avec PowerShell (en administrateur)**
1. Appuyez sur la touche Windows, tapez `PowerShell`, faites un clic droit sur « Windows PowerShell » et choisissez **Exécuter en tant qu'administrateur**.
2. Lancez : `Restart-Service Navidrome`
3. Vérifiez : `Get-Service Navidrome` doit afficher `Running`.

**Avec l'Invite de commandes (en administrateur)**
- `net stop Navidrome` puis `net start Navidrome`

**Remarques**
- Si le nom du service est différent sur votre machine, `Get-Service *navi*` (PowerShell) ou la fenêtre Services affiche le nom réel.
- « Accès refusé » signifie que la fenêtre n'a pas été ouverte en administrateur.
- Le service doit être en cours d'exécution chaque fois que vous utilisez Blackcoat. Si l'application ne parvient pas à joindre Navidrome, vérifiez d'abord la fenêtre Services.
- Redémarrer Navidrome ne redémarre pas Blackcoat. Blackcoat n'est pas un service : c'est l'application de la zone de notification (voir « Redémarrer Blackcoat » ci-dessous).

### ffmpeg (onglet Téléchargements)

- Le plus simple : laissez `setup.bat` le proposer (répondez O). Il exécute `winget install Gyan.FFmpeg`.
- À la main : dans une Invite de commandes, lancez `winget install Gyan.FFmpeg`. Sans winget, téléchargez une version sur https://www.gyan.dev/ffmpeg/builds/ et ajoutez son dossier `bin` au PATH.
- Vérifiez : ouvrez une **nouvelle** Invite de commandes et lancez `ffmpeg -version`. S'il est toujours introuvable, fermez votre session Windows et rouvrez-la, puis relancez la vérification de l'installation.

### yt-dlp (onglet Téléchargements)

Installé par `setup.bat`. Quand les téléchargements commencent à échouer, lancez `update_ytdlp.bat`, puis redémarrez Blackcoat.

### beets (facultatif, identification auto après téléchargement)

1. Laissez `setup.bat` l'installer (répondez O), ou plus tard : `.venv\Scripts\python.exe -m pip install beets pylast requests`.
2. Créez sa configuration : `.venv\Scripts\beet config -e`. Réglez `directory` sur votre dossier de musique, enregistrez et fermez.
3. Dans Blackcoat, ouvrez Settings > Downloads / Beets et indiquez ce fichier de configuration.

## 2. Installer Blackcoat

1. Décompressez ce dossier à un endroit permanent, par exemple `C:\Blackcoat`. Évitez Téléchargements, le Bureau et les dossiers synchronisés par OneDrive. Ne le lancez pas depuis l'intérieur du zip.
2. Double-cliquez sur `setup.bat`. Il vérifie Python, crée un environnement privé (`.venv`), installe les paquets et propose d'installer ffmpeg et beets. Cela prend quelques minutes la première fois. Laissez la fenêtre ouverte jusqu'à « Done ».
   - Si le script s'arrête sur une erreur, lisez les dernières lignes, corrigez la cause (par exemple Python absent du PATH) et relancez `setup.bat`. Vous pouvez le répéter sans risque.
3. Double-cliquez sur `Blackcoat.bat`. Une icône apparaît dans la zone de notification (près de l'horloge, parfois sous la flèche `^`) et l'application s'ouvre dans votre navigateur à l'adresse http://localhost:8005. Le premier démarrage peut être long, car le cache de la bibliothèque est construit avant l'ouverture de la page ; l'icône a un point ambre tant que le serveur n'est pas prêt.
4. La première fois, Settings s'ouvre de lui-même :
   - **Onglet General :** dossier de musique, URL de Navidrome (`http://127.0.0.1:4533`), nom d'utilisateur et mot de passe Navidrome, et chemin de `navidrome.db`. Cliquez sur **Save**.
   - La **vérification de l'installation** au bas de cet onglet indique ce qui est prêt et ce qui manque. Relancez-la après chaque correction.

Si Windows SmartScreen ou votre pare-feu pose une question au sujet de Python ou de l'application, autorisez-la sur les **réseaux privés** (nécessaire pour l'adresse du téléphone ci-dessous).

## Redémarrer Blackcoat

Blackcoat s'exécute depuis la zone de notification, pas comme service Windows.

- **Redémarrer :** clic droit sur l'icône, puis **Restart server**. Attendez que le point ambre disparaisse.
- **Arrêter / démarrer :** même menu, **Stop server** / **Start server**.
- **Quitter complètement :** menu de l'icône, **Quit**. Relancez avec `Blackcoat.bat`.
- **Démarrer avec Windows :** menu de l'icône, cochez **Start with Windows**. Un petit fichier `Blackcoat.vbs` est ajouté à votre dossier Démarrage ; décochez pour le retirer.
- **Quelque chose est bloqué :** utilisez plutôt `Blackcoat_Console.bat`. Il exécute le serveur dans une fenêtre de console, avec rechargement automatique et sans icône ; fermez la fenêtre pour l'arrêter. N'utilisez qu'un seul des deux lanceurs à la fois (les deux utilisent le port 8005).

Note : les menus et boutons de l'application (Settings, Save, Run check, menu de l'icône) restent en anglais.

## Utilisation quotidienne

- `Blackcoat.bat` démarre l'application (icône : clic droit pour redémarrer, voir le journal et « Start with Windows »).
- Sur un téléphone connecté au même Wi-Fi : utilisez « Copy phone address » du menu de l'icône.
- L'application n'a pas de connexion par mot de passe. Gardez-la sur votre réseau domestique et ne redirigez jamais son port (8005) vers Internet.
- Tout ce que l'application écrit (réglages, files d'attente, règles, copies et images de listes de lecture, historique des téléchargements, journaux) se trouve dans le dossier `data` à côté de l'application. `data\config.json` contient le mot de passe Navidrome en clair : ne le partagez pas. Pour sauvegarder ou déplacer l'installation, copiez `data`.

## Mise à jour

1. Quittez Blackcoat (menu de l'icône > Quit).
2. Décompressez la nouvelle version par-dessus l'ancien dossier. Le dossier `data` n'est pas dans le zip : vos réglages sont conservés.
3. Relancez `setup.bat` une fois (il n'ajoute que ce qui a changé).
4. Démarrez `Blackcoat.bat`.

## Dépannage

- Ouvrez d'abord Settings > General > Run check ; il nomme l'élément manquant.
- `data\logs\server.log` contient la sortie du serveur (menu de l'icône : « View server log »).
- « Impossible de joindre Navidrome » : le service est arrêté ou l'URL est incorrecte. Vérifiez dans la fenêtre Services (voir plus haut) et ouvrez http://localhost:4533.
- Port 8005 déjà utilisé : une autre copie est en cours d'exécution. Quittez-la depuis l'icône, ou redémarrez Windows.
- Les genres ou albums semblent périmés après une modification de fichiers hors de l'application : lancez un balayage dans Navidrome, puis rechargez la page.
