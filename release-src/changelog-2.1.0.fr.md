# Codie Wallpaper 2.1.0

La 2.1 apporte la version Linux, écrite par DGdev91, et passe à une version récente d'Electron.

## Linux (AppImage)
- **Première version Linux**, en un seul fichier AppImage. Le personnage se tient sur le bureau, dans une fenêtre transparente que tu déplaces à la souris ; le fond d'écran du bureau n'est pas remplacé.
- **Taille du personnage et « toujours au premier plan »** dans le menu de l'icône de la barre des tâches.
- **Capture d'écran sous Wayland** par la fenêtre de partage du système : tu choisis une fenêtre ou un écran, et l'application ne voit que cela. Le choix est retenu et se change dans les réglages.
- Essayée sur KDE Plasma 6 (Wayland). La pause automatique et la détection des jeux ne fonctionnent que là ; les autres bureaux n'ont pas été essayés.

## Sécurité
- **Nouveau coffre pour les secrets** (appairage du Pod, clés et jetons), chiffrés avec une clé que protège le système. Ceux de la 2.0 sont repris à la première ouverture.
- Après l'enregistrement de nouveaux secrets, un retour à la 2.0 demande de réappairer le Pod et de ressaisir les clés.
