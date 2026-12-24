# Porting Codie Wallpaper to Linux

*En français : ce guide liste ce qui est propre à Windows dans le code et propose un ordre de travail pour un port Linux.*

**Status: done, as an AppImage** (see the Linux section of the [README](../README.md#linux-appimage)). On Linux the character lives in a movable transparent window above the desktop rather than replacing the wallpaper. Tested on KDE Plasma 6 (Wayland); not tested on GNOME, Sway or Hyprland. The rest of this page is the analysis written before the port, kept for reference.

## What should carry over

The 3D rendering (three.js, three-vrm), chat, voice, scenes, animation library, animation studio, streaming mode, OBS pages and the signed Pod client are plain Electron, web or Node.js code. The data folder already falls back to `~/.config/codie-wallpaper` when `APPDATA` is missing (`src/shared/device.mjs`).

## What blocks startup today

`src/main/desktop.mjs` and `src/main/perf-native.mjs` call `koffi.load('user32.dll')` **at import time**, and `main.mjs` imports both. The app therefore fails on Linux before opening any window. `test/perf-rules.test.mjs` imports `perf-native.mjs` too, so it fails as well.

## Windows-specific code

| Where | What it does | On Linux |
|---|---|---|
| `src/main/desktop.mjs` | Puts the window behind the desktop icons (WorkerW), moves it, reads the current wallpaper path. | The main piece of work, see below. |
| `src/main/perf-native.mjs` | Foreground window, window rectangles, screen coverage, process list, per-process GPU load (PDH). | Start with stubs. `/proc` can provide processes; the rest depends on X11 or the compositor. |
| `src/main/performance.mjs`, `perf-rules.mjs` | Automatic pause. The decision is pure and tested; only the measurements are native. | `normalizeExe()` appends `.exe` to names without a dot. |
| `src/main/mic.mjs` | Detects push-to-talk key release with `GetAsyncKeyState`. | Loading is already guarded. Toggle and hands-free modes don't need it. |
| `src/main/game-companion.mjs`, `game-capture.mjs` | Finds the game in front and crops a screen capture to its window. | Relies on `perf-native.mjs` and on Electron screen capture (a portal prompt under Wayland). |
| `src/main/main.mjs`, `physicalBounds()` and the performance target | `screen.dipToScreenRect`. | Windows-only in Electron 33: compute from `bounds` and `scaleFactor`. `game-capture.mjs` uses `screenToDipPoint` and `dipToScreenPoint`, also Windows-only. |
| `src/main/main.mjs`, `setStartAtLogin()` | `app.setLoginItemSettings`. | Not supported by Electron on Linux: write a `~/.config/autostart/*.desktop` file. |
| `src/main/main.mjs`, browser paths | Looks for Chrome, Edge and Brave in Program Files. | Add Linux paths. |
| `safeStorage` (keys, pairing credential) | Encrypted with Windows DPAPI. | Needs a keyring (libsecret or KWallet). Without one, Electron may use the weak `basic_text` backend: check `safeStorage.getSelectedStorageBackend()` and warn the user. |
| `package.json`, `build` | NSIS installer only. | Add a `linux` target (AppImage, deb) and a script: `npm run dist` forces `--win`. |

## The wallpaper window

There is no single method on Linux; it depends on the session:

- **X11**: a window of type `_NET_WM_WINDOW_TYPE_DESKTOP`. Electron exposes this as `new BrowserWindow({ type: 'desktop' })`. Behaviour with desktop icons varies between desktop environments.
- **Wayland, wlroots compositors and KDE Plasma**: the `wlr-layer-shell` protocol, background layer. Electron doesn't expose it, so it needs a helper program.
- **Wayland, GNOME**: no `wlr-layer-shell`; it would take a GNOME Shell extension, or running through XWayland.

X11 with `type: 'desktop'` looks like the simplest first target. Global shortcuts and window positioning are also restricted under Wayland.

Another possible first step: the OBS character page (`http://127.0.0.1:7827/character`) shows the character in a browser, without any desktop integration.

## Suggested order

1. Move the native code behind a platform layer, for example `src/main/platform/win32/` and `src/main/platform/linux/` with the same exports, chosen from `process.platform`. **Windows behaviour must not change.** This makes a good first pull request on its own.
2. Provide Linux stubs: no coverage, no foreground window, no GPU load. The app should then start, with settings and chat working.
3. Get `npm test` passing on Linux.
4. Wallpaper window under X11, then Wayland.
5. Autostart, keyring warning and packaging.
6. Automatic pause and game companion.

Exports the platform layer must provide:

- `desktop.mjs`: `attachToDesktop(win, bounds)`, `moveInDesktop(win, bounds)`, `squareCorners(win)`, `currentWallpaperPath()`
- `perf-native.mjs`: `runningProcesses()`, `foregroundWindow()`, `foregroundExe()`, `windowRect(hwnd)`, `listAppWindows(ownPids)`, `coverage(monitor, work, ownPids)`, `GpuCounters`; `aggregate()` is pure and can be shared

## Working without a Pod

- `npm run storybook` opens the real interface pages with a fake Pod. It doesn't load the wallpaper integration, so it's a good first thing to try on Linux.
- `CODIE_WALLPAPER_HOME=<folder>` keeps test data separate.
- `CODIE_WP_DEMO=<folder>` starts the app with a fake Pod. It needs a folder containing the extracted Lilya model, which is not included in this repository.
- Log file: `wallpaper.log` in the data folder.
