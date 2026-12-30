# Codie Wallpaper

*[English](README.md)*

Affiche le personnage de ton Pod CODE27 en **fond d’écran animé sur Windows**, derrière les icônes du bureau.

> **Application communautaire non officielle.** Elle n’est ni développée ni soutenue par CODE27.
> Elle utilise uniquement l’API réseau locale publique du Pod (`codie-openapi`).
> **Les animations officielles du Pod ne sont pas incluses** : l’API ne permet pas de les télécharger.
> L’application fournit ses propres animations de repos, et **la communauté peut en ajouter** (voir plus bas).

Code original de CVincent, voir [CodieHub](https://codiehub.com/en/workshop/works/0a3f47d4-51b7-4ae9-b16f-ef315181b169)

## Fonctions

- **Personnage en fond d’écran** : modèle VRM rendu en 3D derrière les icônes, sur l’écran de ton choix.
- **Tes modèles personnalisés** : l’app liste les tenues personnalisées de ton Pod et les télécharge en un clic.
- **Rendu proche du Pod** : ombres et contours calculés comme sur l’appareil, avec les vraies couleurs des textures.
- **Plusieurs écrans** (Windows) : la même scène partout ou une scène par écran, avec un personnage qui passe d’un écran à l’autre ou présent sur chacun.
- **Suit ton Pod** : quand tu changes de personnage ou de tenue sur le Pod, le fond d’écran et la discussion changent aussi, et les messages écrits depuis le téléphone apparaissent dans la discussion ouverte.
- **Position, zoom, rotation, arrière-plan** : ton fond d’écran actuel, une couleur, une image ou une **vidéo en boucle** (`.mp4`, `.webm`), avec réglage de la vitesse.
- **Fenêtre de discussion** (`Ctrl+Alt+C`, ou l’icône de la barre des tâches) : écris à ton personnage et envoie-lui des **photos** (bouton 📎, `Ctrl+V` ou glisser-déposer) ou une capture d’écran. Ses réponses s’affichent au fur et à mesure. La voix sort **du PC** (bouche synchronisée sur le bureau) ou du Pod, au choix. L’historique est celui du Pod, avec les photos.
- **Réglages centralisés** : une fenêtre avec une page par sujet (Tableau de bord, Connexion, Personnage, Fond d’écran, Animations, Voix, Micro, Compagnon de jeu, Streaming, Prompt Studio, Performances, Intégrations, Pod, Général).
- **Micro du PC** (Réglages › Micro) : parle à ton personnage en appuyant sur un raccourci (même en jeu), en basculant, en mains libres ou avec un mot d’activation (bêta). Un simple clic sur 🎙 écoute jusqu’à ce que tu te taises. Si tu lui coupes la parole, elle s’arrête, finit sa phrase ou attend. Le micro n’est ouvert que pendant l’écoute.
- **Émotions** : son visage réagit à l’émotion de ses réponses.
- **Compagnon de jeu** : profils par jeu (rôle, objectifs, applications lancées avec le jeu), commentaires automatiques sur la fenêtre du jeu, rappel de pause, et un outil « regarder le jeu » que le Pod peut utiliser quand tu lui demandes. Les jeux dont la fenêtre ne se capture pas (DirectX) sont vus par l’écran recadré. `Ctrl+Alt+P` met les commentaires en pause. Option « Se souvenir des échanges pendant le jeu » ; sinon, et toujours en live, conversation hors mémoire gardée chiffrée sur le PC.
- **Prompt Studio** : consigne générale, consignes en privé et en live, rôle du jeu en cours, avec l’aperçu de ce que reçoit le Pod.
- **Intégrations (bêta)** : serveurs MCP à ajouter en collant la configuration donnée par l’outil (JSON, TOML de Codex, `claude mcp add`), testés avant l’enregistrement, avec connexion par compte pour les services en ligne et une suggestion de navigateur pilotable (Playwright) ; programmes locaux ou services web, outil par outil : autorisé, demander d’abord, masqué et agents de code (Claude Code, Codex) que le Pod peut utiliser (« demande à Claude… », « demande à Codex… » ou « sur l’ordinateur… »), toujours confirmés sur le PC. Un contenu extérieur (chat, événement de stream, capture, image) ne peut **jamais** déclencher un outil : cette règle n’est pas réglable.
- **Plusieurs Pods** : appaire-en autant que tu veux et choisis lequel est actif (Réglages › Connexion).
- **Réglages du Pod** (Réglages › Pod) : écran et luminosité, profils d’IA et choix par fonction, « à propos de moi », langue, comportement proactif, alarmes et rappels, mémos, et **lumières** (projets, application en un clic, réactions pendant un live, éditeur de lumières avec aperçu sur le Pod, serveur MCP `codie-lights` pour Claude).
- **Mode streaming** (Réglages › Streaming, ou le bouton écran de la discussion) :
  - **Écran commenté** : elle regarde un écran ou une fenêtre et réagit quand la scène change. `Ctrl+Alt+G` déclenche un commentaire immédiat.
  - **Chat Twitch** : elle lit le chat de ta chaîne (en lecture seule, sans compte ni jeton) et répond à voix haute aux spectateurs par leur pseudo, en alternant avec l’écran. Elle remercie pour les abonnements, les bits et les raids. Elle privilégie les questions, les messages qui la nomment et les nouveaux venus.
  - **Live gaming et remerciements** : mélange jeu et chat avec priorités, remerciements par type d’événement avec un seuil (ignorer un seul abonnement offert, réagir dès 5), regroupement des rafales, et une réaction agacée si tu l’interromps trop souvent.
  - **Autres plateformes (bêta)** : compte bot Twitch pour répondre par écrit (interrupteur « réponses publiques »), chat YouTube d’un live, chat Kick, Streamer.bot (qui relaie aussi TikTok LIVE).
  - **Garde-fous** : bots et commandes ignorés, mots bloqués, liens retirés, filtre par rôle (abonnés, modos), une réponse par personne et par minute. Les messages supprimés par tes modos ne sont jamais lus. Les messages du chat lui sont présentés comme des citations, pas comme des consignes.
  - **Sous-titres pour OBS** : une adresse locale à ajouter en *Source navigateur*. Le son passe par la capture audio du bureau.
  - **Personnage pour OBS** : le personnage seul, sur **fond transparent** et avec un éclairage neutre, en *Source navigateur* (pas de chroma key ni de module à installer). Cadrage propre à OBS, bouche synchronisée sur la voix, voix jouée dans OBS en option.
- **Pause automatique** (réglages › Performances) : l’animation s’arrête quand un jeu ou une vidéo est en plein écran sur l’écran du fond, qu’une fenêtre agrandie le cache, que la session est verrouillée, qu’une application de ta liste tourne (ouverte, au premier plan ou **quand elle utilise le GPU**, pratique pour Ollama ou ComfyUI) ou que les autres programmes dépassent un seuil de charge GPU. La mesure passe par les compteurs de Windows : NVIDIA, AMD et Intel. Le fond d’écran ne se compte pas lui-même, et la reprise attend 15 s de calme pour ignorer les creux entre deux étapes de génération.
- **Interface moderne** : fenêtres sans barre de titre classique, boutons natifs de Windows, effet Mica de Windows 11, et thème clair ou sombre qui suit Windows.
- **Mode Vivant** (studio d’animation) : un diagramme décide de ce que fait le personnage au repos, quand il change de pose et quels gestes vont avec chaque émotion, le salut et la parole.
- **Packs d’animations** : trois personnalités fournies, **Young Lady** (vive et expressive), **Glamour** (élégante et sûre d’elle) et **Handsome** (jeune homme décontracté), chacune avec 150 à 175 animations et son mode Vivant. Tu peux aussi exporter ton propre pack et importer ceux des autres.
- **Animations de repos intégrées** : regarder autour, pencher la tête, s’étirer, mains dans le dos, changer d’appui, petit sourire, coucou, et bâiller ou somnoler la nuit. Plus une respiration permanente, le clignement des yeux et le regard qui suit la souris.
- **Présence** : elle suit ta souris des yeux, en tournant un peu la tête (30° au plus, réglable), et te salue quand la souris revient près d’elle.
- **Bibliothèque d’animations de la communauté** : fichiers `.vrma`, `.fbx` (Mixamo), `.vmd` (MikuMikuDance) et packs `.zip`.
- **Studio d’animation** (Réglages › Animations, ou l’icône de la barre des tâches) : crée ou retouche des animations sur ton personnage (IK ou squelette, préréglages de mains, expressions, capture de pose depuis la webcam ou une vidéo, respiration automatique réglable, en cycles égaux, ajoutée à la lecture et à l’export sans créer de clés ; boucle avec clé fantôme sur la dernière image ; son de référence (mp3, wav…) joué pendant la lecture avec sa forme d’onde sous la frise, non exporté ; frise zoomable à la molette et navigable ; vidéo ou image de capture affichée en fond de la vue, calée sur la frise ; caméra verrouillable et 9 angles enregistrables, touches 1 à 9 ; outils déplacer et tourner, touches T et R, avec un transformateur dans le coin de la vue), puis envoie-les au fond d’écran en `.vrma`. Projets `.codieanim` dans `%APPDATA%\codie-wallpaper\anim-editor\projets`. Claude peut t’aider dans le studio par MCP (`npm run studio:mcp`).
- **Accueil** : au premier démarrage, une scène par défaut et, une fois le Pod appairé, le choix du personnage à afficher.
- **Le Pod est trouvé tout seul sur le réseau** (mDNS), même si son adresse IP change.
- **Mises à jour automatiques** depuis les releases GitHub (application installée seulement) : installer automatiquement, avertir seulement ou ne pas vérifier.
- **9 langues** : français, English, 日本語, 简体中文, Español, Italiano, Deutsch, Português (Brésil), 한국어 (Réglages › menu de langue ; par défaut, la langue du système).

## Linux (AppImage)

```sh
chmod +x Codie-Wallpaper-*.AppImage
./Codie-Wallpaper-*.AppImage
```

Sous Linux, le fond d’écran de ton bureau n’est **pas** remplacé : le personnage se tient sur le bureau, dans une fenêtre transparente. Fais-le glisser pour le déplacer ; l’icône de la barre des tâches règle sa taille et l’option « toujours au premier plan ». Les scènes et les arrière-plans ne s’appliquent pas.

| Bureau | Comment la fenêtre est placée | Remarques |
|---|---|---|
| KDE Plasma 6, Wayland | fenêtre Wayland native, placée par un script KWin chargé tant que l’app tourne | testé sur Plasma 6.8 |
| GNOME, Sway, Hyprland… (Wayland) | XWayland | les raccourcis globaux et le regard ne réagissent qu’au-dessus des fenêtres XWayland |
| Sessions X11 | gestionnaire de fenêtres EWMH | la transparence demande un compositeur |

- **Pause automatique en plein écran ou fenêtre agrandie, et détection des jeux** : KDE Wayland seulement.
- **Sans icône dans la barre des tâches** (GNOME sans l’extension AppIndicator) : relance l’AppImage pour ouvrir les réglages, ou avec `--chat`, `--mic` ou `--quit`. Tu peux les associer à des raccourcis du système.
- **Appuyer pour parler** : un appui lance l’écoute ; le silence ou un second appui envoie.
- **Capture d’écran** : sous Wayland, par `xdg-desktop-portal` et PipeWire : tu choisis une fenêtre ou un écran dans la fenêtre du système, et l’application ne voit que cela. Le choix est retenu (un pour le partage d’écran, un par jeu) et se change dans les réglages.
- La zone transparente de la fenêtre reçoit aussi les clics : évite de la placer sur les icônes du bureau.

## Installation (développement)

Scripts de compilation (résultat dans `dist/`) :

| Cible | Sous Linux | Sous Windows |
|---|---|---|
| AppImage Linux | `./build_linux.sh` | non pris en charge, utilise WSL |
| Installateur Windows | `./build_windows.sh` (demande wine) | `build_windows.bat` |

Créer l’AppImage demande un environnement Linux. Sous Windows, nous conseillons WSL : lance-y `./build_linux.sh`, avec Node.js installé dans WSL.

Il faut Linux, ou Windows 10 ou 11, et Node.js 22.12 ou plus récent.

```powershell
npm install
npm start
```

Au premier lancement, la fenêtre de réglages s’ouvre.
1. Clique sur **Rechercher**, choisis ton Pod, puis clique sur **Appairer**.
2. Saisis le code à 6 chiffres affiché sur l’écran du Pod.
3. Dans **Modèles**, clique sur **Télécharger**, puis sur **Afficher**.

L’icône de la barre des tâches rouvre les réglages : clic droit, puis **Réglages…**, ou double-clic.

## Ajouter des animations

### Choisir un pack

En haut de **Réglages › Animations**, clique sur un pack, puis choisis :

- **Animations seulement** : elles rejoignent ta bibliothèque, et ton mode Vivant ne change pas.
- **Animations et mode Vivant** : le personnage vit tout de suite avec ce pack, debout environ la moitié du temps. Ton diagramme est mis de côté (dossier `alive-sauvegardes`) et tu peux le reprendre sur la même page.

Rien n’est installé sans ton accord. Reprendre un pack ajoute ce qui manque et garde les animations que tu as modifiées. Les animations des trois packs fournis (`src/packs`) sont sous licence CC0.

### Ajouter des fichiers

Glisse-dépose tes fichiers dans la page **Réglages › Animations**, ou utilise **Importer…**.

| Format | Origine | Remarque |
|---|---|---|
| `.vrma` | VRM Animation (VRoid, BOOTH, etc.) | Le format natif VRM : le meilleur choix. |
| `.fbx` | [Mixamo](https://www.mixamo.com) | Télécharge-les en « FBX Binary », **Without Skin**. Elles sont adaptées automatiquement au squelette VRM. |
| `.vmd` | MikuMikuDance (MMD) | Mouvements de danse MMD, convertis à l’import vers le squelette VRM : pose A des bras ramenée en pose T, IK des jambes (pieds plantés), translations de センター mises à l’échelle du personnage, voyelles et clignements vers les expressions VRM. Seules les expressions contenues dans le fichier du mouvement sont reprises : les fichiers d’expressions séparés (`face.vmd`, `lip.vmd`) ne s’importent pas seuls. |
| `.zip` | Pack partagé par la communauté | Contient des `.vrma`, `.fbx` ou `.vmd`, et un `pack.json` facultatif (image, mode Vivant). |

Une animation ajoutée se joue une fois placée dans le diagramme du mode **Vivant** (**Réglages › Animations › Ouvrir le studio d’animation**). Chacune peut aussi être désactivée.

La catégorie d’un pack (`idle`, `greeting`, `sleepy`, `talk` ou `gesture`) sert seulement à remplir le diagramme à sa première création.

### Créer un pack

Le plus simple : **Réglages › Animations › Exporter mon pack…**. Donne-lui un nom et une image, choisis les animations, et ajoute ton mode Vivant si tu veux. Tu obtiens un `.zip` à partager.

À la main : mets tes fichiers dans un `.zip`, avec un `pack.json` à la racine. Un modèle se trouve dans [`examples/pack-exemple/pack.json`](examples/pack-exemple/pack.json) :

```json
{
  "name": "Idles du quotidien",
  "author": "TonPseudo",
  "license": "CC-BY 4.0",
  "url": "https://lien-vers-ta-page",
  "description": "Des petits gestes de tous les jours.",
  "image": "cover.webp",
  "animations": [
    { "file": "regarder_le_ciel.vrma", "label": "Regarder le ciel", "category": "idle", "weight": 1.5 },
    { "file": "coucou.fbx", "label": "Coucou", "category": "greeting" },
    { "file": "bailler.vrma", "category": "sleepy", "weight": 3 }
  ]
}
```

`weight` vaut entre 0,2 et 3 et sert de la même façon. Tous les champs sont facultatifs. L’image peut être en PNG, JPEG ou WebP. Le champ `alive` contient le diagramme du mode Vivant : l’export le remplit pour toi.

**Avant de partager un pack, vérifie que tu as le droit de redistribuer ses animations.** Les animations Mixamo peuvent être utilisées dans tes projets, mais pas forcément redistribuées telles quelles. Le plus sûr est de partager des animations que tu as créées toi-même, ou dont la licence le permet.

### Mode Vivant

Ouvre le studio par **Réglages › Animations › Ouvrir le studio d’animation**, puis choisis **Vivant** en haut. Le diagramme montre tout ce que fait le personnage :

- **Boucle** : une pose où il reste, par exemple debout ou à genoux. Ses sorties sont ce qui peut s’y passer : repos, salut, parole et chaque émotion.
- **Lecture seule** : une animation jouée une fois, puis retour à la boucle, ou passage vers une autre boucle pour changer de pose.
- **Groupe aléatoire** : plusieurs animations au choix. Sur la sortie du repos, un nouveau délai est tiré au hasard à chaque fois.

Glisse une animation de la bibliothèque dans le diagramme, puis relie-la à une sortie. Une émotion sans lien ne change que le visage. Le fond d’écran, les scènes avec la pose « Vivante » et la page OBS suivent tous ce diagramme. **↺ Diagramme par défaut** remet celui de base (Ctrl+Z pour annuler).

Dans le mode **Animation**, une animation peut partir de la pose du moment au lieu d’une pose fixe : laisse les premières images sans clé.

Les modèles VRM 1 et VRM 0.x sont pris en charge.

## Mises en scène

L’**éditeur de scène** (Réglages › Arrière-plan › 🎬 Éditeur de scène, ou le menu de l’icône de la barre des tâches) compose un fond d’écran complet :

- **Calques** : images, vidéos, couleurs et dégradés (avec transparence), empilés sous le personnage (arrière-plan) ou par-dessus (avant-plan : feuillage, brume, vignette…). Chaque calque a sa position, sa taille, son opacité, son flou, sa luminosité, sa saturation, son mode de fusion et une **parallaxe** qui suit la souris.
- **Positions du personnage** : plusieurs positions à l’écran, chacune avec son zoom, sa rotation et sa **pose**. La pose peut être les animations de repos, la respiration seule, une animation intégrée ou de la bibliothèque, ou une animation `.vrma` / `.fbx` / `.vmd` fournie avec la scène, en boucle ou **figée** à un instant précis. Pour chaque position, le regard suit la souris ou, au choix, regarde vers l’écran, droit devant (position neutre) ou un point fixe choisi d’un clic dans l’aperçu ; la distance du regard règle sa sensibilité. Le personnage passe d’une position à l’autre avec un fondu, dans l’ordre ou au hasard. Une animation peut tourner en boucle, ou se jouer une fois puis passer à la position suivante ; chaque position dure un temps choisi ou reste en permanence, et peut autoriser les gestes de parole et de salut.
- **Éclairage** : lumière ambiante, lumière principale et contre-jour (couleur, intensité, direction, hauteur), avec des ambiances prêtes à l’emploi (jour, coucher de soleil, nuit, néon, feu de camp, studio).
- **Aperçu en direct** : glisse le personnage pour le placer, molette pour zoomer, Ctrl+Z pour annuler.

### Partager une scène

« 📤 Partager » crée un seul fichier **`.codiescene`** (un ZIP) qui contient `scene.json`, la miniature et les fichiers utilisés. Pour l’installer : « 📥 Importer », ou glisse le fichier dans l’éditeur. Une scène ne contient que des données : l’import refuse les chemins hors du dossier de la scène et les types de fichiers non prévus (seulement des images, des vidéos, et des animations `.vrma` ou `.fbx`). Exemple : [`examples/scenes/coucher-de-soleil.codiescene`](examples/scenes/coucher-de-soleil.codiescene).

**Ne partage que des images, vidéos et animations que tu as le droit de diffuser.**

## Plusieurs écrans

Réglages › **Fond d’écran** › **Plusieurs écrans** (sous Windows, avec au moins deux écrans, hors fenêtre flottante) :

- **La même scène sur tous les écrans**, ou **une scène différente par écran**. Dans l’éditeur de scène, une liste choisit l’écran à préparer.
- **Passe d’un écran à l’autre** : le personnage joue toutes les positions d’un écran, puis continue sur le suivant. Une position réglée sur « Rester en permanence » le garde sur place. Si son écran est caché, il va sur un écran visible.
- **Présent sur chaque écran** : il est affiché partout. La voix, elle, ne sort qu’une fois.
- « Ton fond d’écran actuel » montre la même image Windows sur tous les écrans.

## Pause automatique

Réglages › **Performances**. Le fond d’écran s’arrête de lui-même quand personne ne le voit ou quand un autre programme a besoin de la machine, puis reprend tout seul.

| Règle | Quand l’animation s’arrête | Reprise |
|---|---|---|
| Plein écran | Un jeu ou une vidéo occupe tout l’écran **du fond d’écran** (un plein écran sur l’autre écran ne compte pas). | Immédiate |
| Fenêtre agrandie | Une fenêtre agrandie cache entièrement le fond. | Immédiate |
| Session | Session verrouillée ou mise en veille. | Immédiate |
| Batterie (désactivée par défaut) | Le PC passe sur batterie. | Immédiate |
| Charge GPU | Les **autres** programmes dépassent le seuil choisi (75 % par défaut) pendant 3 s. | Après 15 s sous un seuil plus bas (seuil − 25 points) |
| Applications | Une application de ta liste est **ouverte**, **au premier plan**, ou **utilise le GPU** (plus de 10 %). | Immédiate, ou après 15 s de calme pour « utilise le GPU » |

- « Quand elle utilise le GPU » est fait pour **Ollama** (`ollama.exe`, dont le serveur tourne en permanence) ou **ComfyUI** (`python.exe`) : ouverts mais inactifs, ils ne mettent pas le fond en pause.
- La charge GPU est lue dans les compteurs de Windows (« GPU Engine », WDDM) : **NVIDIA, AMD et Intel**, sans pilote ni outil supplémentaire. Le fond d’écran ne se compte pas lui-même. Si les compteurs manquent, la règle GPU s’affiche « indisponible » et les autres continuent.
- La section affiche en direct l’état (actif, ou en pause et pourquoi), la charge GPU et les programmes qui l’utilisent ; le bouton **+** en ajoute un à la liste.
- En pause, plus rien n’est calculé : la dernière image reste affichée et les vidéos s’arrêtent. Au choix, l’animation peut plutôt **ralentir à 5 images/s**.
- Après **2 minutes de pause**, le modèle quitte la mémoire vidéo, qui reste libre pour le jeu. Il revient tout seul à la reprise.
- Avec plusieurs écrans, **chacun a sa propre pause** : un jeu sur l’un laisse l’autre animé.
- La connexion au Pod reste active : on entend toujours le personnage parler. Si l’écran est caché (jeu, fenêtre agrandie, session verrouillée), rien ne se réveille. S’il est visible et que le modèle est encore chargé, le personnage s’anime le temps de répondre.
- Chaque pause et reprise est notée dans `%APPDATA%\codie-wallpaper\wallpaper.log`, avec la règle et le programme en cause.

## Personnage pour OBS

Réglages › **Streaming** › **Personnage pour OBS (fond transparent)**.

1. Coche la case : l’adresse `http://127.0.0.1:7827/character` s’affiche (le port est celui des sous-titres).
2. Dans OBS : *Sources › + › Navigateur*, colle l’adresse et choisis la taille de la source, par exemple **1080 × 1920** pour un personnage en pied.
3. Règle le cadrage avec les curseurs du panneau (horizontal, vertical, zoom, rotation) : il est indépendant de celui du fond d’écran.

- Le personnage est **seul** : ni arrière-plan, ni calques, ni éclairage de scène, mais un éclairage neutre. OBS gère la transparence des sources navigateur : **pas de chroma key** ni de module comme Spout à installer.
- Il a ses propres animations de repos, joue les animations lancées depuis l’app et bouge la bouche avec la voix.
- **Voix** : par défaut, le son reste sur le PC (OBS le capte avec le son du bureau). L’option « Jouer aussi la voix dans la source OBS » le joue dans la source : coche alors « Contrôler l’audio via OBS » dans la source et coupe la voix du PC, sinon tu l’entendras deux fois.
- La pause automatique du fond d’écran ne touche pas cette source : en jouant en plein écran, ton personnage reste dans le stream.

## Traductions

Le texte français sert de référence : `t('Discussion')` renvoie la traduction de la langue choisie. Les dictionnaires sont dans `src/locales/<langue>.json`. Pour ajouter ou mettre à jour les traductions après une modification :

```
npm run i18n   # extrait les phrases puis traduit celles qui manquent avec Ollama (modèle local)
```

Les traductions ont été faites automatiquement ; les corrections de la communauté sont bienvenues.

## Pour les contributeurs

Les règles du projet sont dans [`CONTRIBUTING.md`](CONTRIBUTING.md). Les notes sur le port Linux sont dans [`docs/LINUX.md`](docs/LINUX.md) (en anglais).

### Organisation du code

| Dossier | Contenu |
|---|---|
| `src/main/` | Processus principal Electron : `main.mjs` (fenêtres, réglages, IPC, barre des tâches), `desktop.mjs` (intégration au bureau WorkerW, via koffi), `chat.mjs` et `turn-audio.mjs` (discussion et voix), `character.mjs` (personnages et tenues du Pod), `animations.mjs` (bibliothèque), `scenes.mjs` (mises en scène), `screen-share.mjs` et `twitch.mjs` (mode streaming), `overlay.mjs` (serveur local des sous-titres), `obs-character.mjs` (personnage pour OBS), `perf-native.mjs`, `perf-rules.mjs` et `performance.mjs` (pause automatique), `studio.mjs` (studio d’animation), `mic.mjs` (micro du PC), `game-companion.mjs` (compagnon de jeu), `tool-host.mjs` (outils déclarés au Pod, sessions contaminées), `mcp-host.mjs`, `mcp-auth.mjs` (connexion par compte) et `agents.mjs` (serveurs MCP et agents de code ; lecture des configurations collées dans `shared/mcp-config.mjs`), `platforms.mjs` (bot Twitch, YouTube, Kick, Streamer.bot), `lights-bridge.mjs` et `lights-mcp.mjs` (lumières du Pod), `demo.mjs` (faux Pod pour les captures). |
| `src/storybook/` | Storybook (hors installateur) : navigation, histoires, galerie de composants. |
| `src/renderer/` | Pages des fenêtres. Les réglages sont dans `control.html` / `control.mjs`, avec un module par page complexe (`settings-streaming.mjs`, `settings-pod.mjs`, `settings-integrations.mjs`). `wallpaper.mjs` fait le rendu 3D du fond d’écran ; il sert aussi à l’aperçu de l’éditeur de scène et à la page OBS. `motion.mjs` est le moteur d’animation, `vmd.mjs` l’import MikuMikuDance. |
| `src/packs/` | Packs d’animations fournis avec l’application (CC0) : un dossier par pack, avec son `pack.json`, son image et ses `.vrma`. |
| `src/studio/` | Studio d’animation : éditeur, squelette de travail, IK, capture de pose, export `.vrma`, serveur MCP. |
| `src/shared/` | Client signé de l’API du Pod, découverte mDNS, modèles, traductions. |
| `src/preload/preload.cjs` | Pont `window.codie` entre les pages et le processus principal. |
| `src/locales/` | Dictionnaires (`_source.json` est généré). |
| `src/vendor/three/` | Modules de `three/examples` copiés par `npm run predist` (voir plus bas). |
| `scripts/` | Outils : appairage et appels en ligne de commande, traductions, scènes d’exemple, préparation de la publication. |
| `test/` | Tests (`node --test`). |
| `examples/` | Pack d’animations et scènes d’exemple. |

### Commandes

| Commande | Rôle |
|---|---|
| `npm start` | Lance l’app en développement. |
| `npm test` | Lance les tests. |
| `npm run dist` | Construit l’installateur Windows dans `dist/` (lance d’abord `predist`, qui copie les modules three.js utilisés). |
| `npm run i18n` | Extrait les phrases françaises et traduit celles qui manquent avec Ollama. |
| `npm run studio` | Ouvre le studio d’animation seul. |
| `npm run studio:mcp` | Serveur MCP du studio, pour Claude. |
| `npm run pair`, `npm run device` | Appairage et appel signé de l’API du Pod en ligne de commande. |
| `npm run storybook` | Storybook de l’interface : les vraies pages avec un faux Pod et des états prédéfinis (`src/storybook/stories.mjs`). |
| `npm run storybook:capture` | Une capture PNG de chaque histoire dans `storybook-shots/` (fenêtres cachées). |

### À savoir

- **Construction** : electron-builder retire les dossiers `examples` des dépendances. Les modules de `three/examples/jsm` sont donc copiés dans `src/vendor/three/addons`, et les importmaps pointent là.
- **Sécurité des pages** : `wallpaper.html` autorise son importmap en ligne par une empreinte sha256 dans sa CSP. Toute modification de l’importmap demande une nouvelle empreinte (`test/csp.test.mjs` la vérifie).
- **Texte de l’interface** : écris-le en français, il sert de clé de traduction. Lance ensuite `npm run i18n`.
- **Licences** : l’app ne s’appuie que sur l’API publique du Pod (`codie-openapi-en.json`). Ne copie pas le code d’autres logiciels CODE27.

## Données et confidentialité

- L’app ne parle qu’à ton Pod, sur ton réseau local, sauf si tu actives une plateforme de stream (Twitch en lecture anonyme, ou les comptes et clés que tu ajoutes : bot Twitch, YouTube, Kick, Streamer.bot) ou un serveur MCP web.
- Les clés et jetons (bot Twitch, YouTube, serveurs MCP) sont chiffrés avec la protection de données de Windows et ne sont jamais envoyés au Pod.
- Le son du micro n’est envoyé au Pod que pendant que tu parles (raccourci, bascule, ou voix détectée en mains libres).
- Les photos et les captures d’écran du mode streaming sont envoyées à ton Pod pour qu’il les décrive. Par défaut, rien n’est gardé dans son historique.
- La conversation hors mémoire (pendant le jeu ou un live) reste sur le PC, chiffrée (`offline-chat.bin`, 300 messages au plus).
- Les sous-titres et le personnage pour OBS sont servis uniquement sur `127.0.0.1` : ils ne sont pas accessibles depuis le réseau. La page du personnage ne lit que le modèle affiché et les animations activées.
- L’identifiant d’appairage est chiffré avec la protection de données de Windows, dans `%APPDATA%\codie-wallpaper`.
- Les modèles téléchargés et les animations restent dans ce même dossier.

## Problèmes connus

- Un jeu en plein écran exclusif cache naturellement le fond d’écran ; la pause automatique arrête alors aussi son calcul.
- La pause « fenêtre agrandie » s’applique dès qu’une fenêtre couvre tout l’écran du fond, même si tu travailles sur l’autre écran. Décoche-la si tu préfères garder l’animation.
- Testé sur Windows 11 24H2. Les versions plus anciennes de Windows utilisent une autre méthode d’intégration au bureau, qui est prévue mais n’a pas encore été testée.
- Journal de diagnostic : `%APPDATA%\codie-wallpaper\wallpaper.log`.
