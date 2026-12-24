# Contribuer / Contributing

*[English below](#english)*

Les contributions sont bienvenues. Pour le port Linux, voir [`docs/LINUX.md`](docs/LINUX.md).

1. Crée un fork, puis une branche par sujet.
2. `npm install`, puis `npm start` (Node.js 22.12 ou plus récent). L'organisation du code est décrite dans le [README](README.fr.md#pour-les-contributeurs).
3. Lance `npm test` avant d'ouvrir la pull request, et ajoute des tests pour toute logique pure.

**Règles du projet**

- **Sécurité, sans exception** : un contenu extérieur (chat de stream, événement, capture d'écran, image, résultat d'un outil de lecture) ne doit **jamais** pouvoir déclencher un outil (MCP, agent de code, outil du Pod). Aucun réglage ne doit pouvoir lever cette protection. Voir `toolsFor()` dans `src/main/chat.mjs` et `test/security-tools.test.mjs`.
- **API du Pod** : seulement l'API locale publique. Ne copie pas le code d'autres logiciels CODE27.
- **Serveur local** : il n'écoute que sur `127.0.0.1` et vérifie l'en-tête Host.
- **Langue** : les commentaires et les textes de l'interface sont en français ; le texte français sert de clé de traduction. Si tu n'écris pas le français, propose ton texte en anglais dans la pull request.
- **Contenus** : pas de modèle de personnage (`.vrm`), d'animation ni d'image que tu n'as pas le droit de diffuser.
- **Données personnelles** : retire les adresses IP, jetons et conversations des journaux et des captures avant de les publier.

**Publier une version** (mainteneur)

1. Dans une pull request : augmente `version` dans `package.json` et ajoute `release-src/changelog-<version>.en.md` et `.fr.md`.
2. Une fois la pull request fusionnée dans `main` : onglet **Actions › Release › Run workflow**. Les tests passent, puis les installateurs sont compilés et joints à une release en brouillon.
3. Onglet **Releases** : essaie les fichiers du brouillon, puis **Publish release**. GitHub crée le tag et ajoute le code source en `.zip`.

## English

Contributions are welcome. For the Linux port, see [`docs/LINUX.md`](docs/LINUX.md).

1. Fork the repository and use one branch per topic.
2. `npm install`, then `npm start` (Node.js 22.12+). The code layout is described in the [README](README.md#for-contributors).
3. Run `npm test` before opening a pull request, and add tests for any pure logic.

**Project rules**

- **Security, no exceptions**: outside content (stream chat, events, screenshots, images, the result of a reading tool) must **never** be able to trigger a tool (MCP, code agent, Pod tool), and no setting may lift this protection. See `toolsFor()` in `src/main/chat.mjs` and `test/security-tools.test.mjs`.
- **Pod API**: public local API only. Do not copy code from other CODE27 software.
- **Local server**: it only listens on `127.0.0.1` and checks the Host header.
- **Language**: code comments and interface text are in French, and the French text is the translation key. If you don't write French, propose your text in English in the pull request.
- **Assets**: no character model (`.vrm`), animation or image you are not allowed to redistribute.
- **Personal data**: remove IP addresses, tokens and conversations from logs and screenshots before posting them.

**Publishing a version** (maintainer)

1. In a pull request: raise `version` in `package.json` and add `release-src/changelog-<version>.en.md` and `.fr.md`.
2. Once it is merged into `main`: **Actions › Release › Run workflow**. The tests run, then the installers are built and attached to a draft release.
3. **Releases** tab: try the files from the draft, then **Publish release**. GitHub creates the tag and adds the source code as a `.zip`.
