# Codie Wallpaper 2.1.0

La 2.1 apporte la version Linux, écrite par DGdev91, et les mises à jour automatiques. Elle passe aussi à une version récente d'Electron.

## Linux (AppImage)
- **Première version Linux**, en un seul fichier AppImage. Le personnage se tient sur le bureau, dans une fenêtre transparente que tu déplaces à la souris ; le fond d'écran du bureau n'est pas remplacé.
- **Taille du personnage et « toujours au premier plan »** dans le menu de l'icône de la barre des tâches.
- **Capture d'écran sous Wayland** par la fenêtre de partage du système : tu choisis une fenêtre ou un écran, et l'application ne voit que cela. Le choix est retenu et se change dans les réglages.
- Essayée sur KDE Plasma 6 (Wayland). La pause automatique et la détection des jeux ne fonctionnent que là ; les autres bureaux n'ont pas été essayés.

## Mises à jour automatiques
- Codie Wallpaper cherche une nouvelle version sur GitHub **au démarrage, au réveil du PC et une fois par jour**. Elle s'installe au démarrage ou à la fermeture, jamais pendant un jeu ou un live.
- **Dans le menu de l'icône :** rechercher une mise à jour, ou l'installer tout de suite.
- **Au choix dans Réglages › Général :** installer automatiquement, avertir seulement ou ne pas vérifier.
- La 2.1 s'installe encore à la main : les versions précédentes ne se mettent pas à jour seules.

## Sécurité
- **Nouveau coffre pour les secrets** (appairage du Pod, clés et jetons), chiffrés avec une clé que protège le système. Ceux de la 2.0 sont repris à la première ouverture.
- Après l'enregistrement de nouveaux secrets, un retour à la 2.0 demande de réappairer le Pod et de ressaisir les clés.
