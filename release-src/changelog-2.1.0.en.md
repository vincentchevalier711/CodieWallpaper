# Codie Wallpaper 2.1.0

Version 2.1 brings the Linux version, written by DGdev91, and automatic updates. It also moves to a recent version of Electron.

## Linux (AppImage)
- **First Linux version**, as a single AppImage file. The character stands on the desktop in a transparent window you can drag around; your desktop wallpaper is not replaced.
- **Character size and "always on top"** in the tray icon menu.
- **Screen capture on Wayland** goes through the system's sharing dialog: you pick a window or a screen, and the app only sees that one. The choice is remembered and can be changed in the settings.
- Tried on KDE Plasma 6 (Wayland). Automatic pause and game detection only work there; other desktops have not been tried.

## Automatic updates
- Codie Wallpaper looks for a new version on GitHub **at startup, when the PC wakes up and once a day**. It installs at startup or on exit, never during a game or a live stream.
- **In the tray icon menu:** check for updates, or install one right away.
- **Your choice in Settings › General:** install automatically, only notify, or do not check.
- Version 2.1 still has to be installed by hand: earlier versions do not update themselves.

## Security
- **New vault for secrets** (Pod pairing, keys and tokens), encrypted with a key protected by the system. Secrets from 2.0 are picked up the first time you open the app.
- Once new secrets have been saved, going back to 2.0 means pairing the Pod and entering your keys again.
