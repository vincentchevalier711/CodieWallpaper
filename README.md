# Codie Wallpaper

*[Français](README.fr.md)*

Shows your CODE27 Pod character on your desktop: an **animated wallpaper behind the icons on Windows**, a **movable transparent window on Linux**.

> **Unofficial community app.** It is not made or endorsed by CODE27.
> It only uses the Pod's public local network API (`codie-openapi`).
> **The Pod's official animations are not included**: the API doesn't allow downloading them.
> The app ships its own idle animations, and **the community can add more** (see below).

Original code by CVincent, see [CodieHub](https://codiehub.com/en/workshop/works/0a3f47d4-51b7-4ae9-b16f-ef315181b169)

![Codie Wallpaper](release-src/banner/banniere-en.jpg)

## Features

- **Character on the desktop**: a VRM model rendered in 3D behind the icons, on the screen of your choice, with position, zoom, rotation and background settings (your current wallpaper, a colour, an image or a looping video).
- **Your custom models**: the app lists your Pod's custom outfits and downloads them in one click.
- **Follows your Pod**: when you change the character or outfit on the Pod, the wallpaper and the chat window change too, and messages written on your phone appear in the open chat.
- **Rendering close to the Pod**: shading and outlines computed as on the device, with the true colours of the textures.
- **Multiple screens** (Windows): the same scene everywhere or one scene per screen, with a character that moves from one to the other or is present on each.
- **Chat window** (`Ctrl+Alt+C`): streamed replies, photos and screenshots, and the Pod's own history. The voice plays on the PC, with lip sync, or on the Pod.
- **PC microphone**: push to talk (even in game), toggle, hands-free or wake word (beta). The microphone is only open while listening.
- **Emotions**: the character's face reacts to the emotion of its replies.
- **Gaming companion**: per-game profiles, automatic comments on the game window, break reminders, and a "look at the game" tool the Pod can use when you ask. `Ctrl+Alt+P` pauses the comments.
- **Prompt Studio**: general, private and live instructions, with a preview of what the Pod receives.
- **Streaming mode**: comments on your screen (`Ctrl+Alt+G` for an immediate one), answers your Twitch chat (read-only, no account needed) with filters and moderation safeguards, thanks viewers, and provides subtitles and a transparent character for OBS. YouTube, Kick, Streamer.bot and Twitch bot replies are in beta.
- **Integrations (beta)**: MCP servers and code agents (Claude Code, Codex) the Pod can use, with per-tool permissions. Agents are always confirmed on the PC.
- **Pod settings**: screen, AI profiles, about me, language, proactive behaviour, alarms, memos, and lights with an editor. You can pair several Pods.
- **Scene editor**, **animation library** and **animation studio** (see below).
- **Automatic pause** when nobody can see the wallpaper or another program needs the GPU.
- **Alive mode**: a diagram decides what she does at rest, when she changes pose and which gestures go with each emotion.
- **Animation packs**: three personalities are included, **Young Lady** (lively and expressive), **Glamour** (elegant and confident) and **Handsome** (laid-back young man), each with 150 to 175 animations and its own Alive mode. You can also export your own pack and import other people's.
- **Built-in idle animations**, breathing, blinking, eyes that follow the mouse, and a greeting when the mouse comes back.
- **Automatic Pod discovery** on the network (mDNS), even if its IP address changes.
- **Automatic updates** from GitHub releases (installed app only): install automatically, only notify, or never check.
- **9 languages**: French, English, Japanese, Simplified Chinese, Spanish, Italian, German, Brazilian Portuguese and Korean.

Outside content (chat, stream events, screenshots, images) can **never** trigger a tool. This rule cannot be turned off.

## Linux (AppImage)

```sh
chmod +x Codie-Wallpaper-*.AppImage
./Codie-Wallpaper-*.AppImage
```

On Linux your desktop wallpaper is **not** replaced: the character stands on the desktop in a transparent window. Drag it to move it; the tray icon sets its size and “always on top”. Scenes and backgrounds do not apply.

| Desktop | How the window is placed | Notes |
|---|---|---|
| KDE Plasma 6, Wayland | native Wayland window, placed by a KWin script loaded while the app runs | tested on Plasma 6.8 |
| GNOME, Sway, Hyprland… (Wayland) | XWayland | global shortcuts and gaze only react over XWayland windows |
| X11 sessions | EWMH window manager | transparency needs a compositor |

- **Automatic pause on fullscreen or maximized windows, and game detection**: KDE Wayland only.
- **No tray icon** (GNOME without the AppIndicator extension): run the AppImage again to open the settings, or with `--chat`, `--mic` or `--quit`. You can bind these to system shortcuts.
- **Push-to-talk**: one press starts listening, silence or a second press sends.
- **Screen capture** on Wayland goes through `xdg-desktop-portal` and PipeWire: you pick a window or screen in the system dialog, and the app only sees that one. The choice is remembered (one for screen sharing, one per game) and can be changed in the settings.
- The transparent area of the window also receives clicks, so keep desktop icons out from under it.

## Running from source

Build scripts (output in `dist/`):

| Target | On Linux | On Windows |
|---|---|---|
| Linux AppImage | `./build_linux.sh` | not supported, use WSL |
| Windows installer | `./build_windows.sh` (needs wine) | `build_windows.bat` |

Building the AppImage needs a Linux environment. On Windows we recommend WSL: run `./build_linux.sh` inside it, with Node.js installed in WSL.

You need Linux, or Windows 10 or 11, and Node.js 22.12 or newer.

```sh
npm install
npm start
```

The settings window opens on first launch.

1. Click **Search**, choose your Pod, then click **Pair**.
2. Enter the 6-digit code shown on the Pod's screen.
3. In the models list, click **Download**, then **Show**.

To reopen the settings, double-click the tray icon, or right-click it and choose **Settings…**.

## Adding animations

### Choosing a pack

At the top of **Settings › Animations**, click a pack, then choose:

- **Animations only**: they join your library, and your Alive mode does not change.
- **Animations and Alive mode**: the character comes alive right away with this pack, standing about half of the time. Your diagram is set aside (`alive-sauvegardes` folder) and you can bring it back on the same page.

Nothing is installed without your consent. Taking a pack again adds what is missing and keeps the animations you have modified. The animations of the three included packs (`src/packs`) are under CC0.

### Adding files

Drag and drop files into **Settings › Animations**, or use **Import…**.

| Format | Source | Notes |
|---|---|---|
| `.vrma` | VRM Animation (VRoid, BOOTH, etc.) | The native VRM format, and the best choice. |
| `.fbx` | [Mixamo](https://www.mixamo.com) | Download as "FBX Binary", **Without Skin**. Retargeted automatically. |
| `.vmd` | MikuMikuDance (MMD) | Dance motions, converted to the VRM skeleton on import. Separate expression files (`face.vmd`, `lip.vmd`) can't be imported on their own. |
| `.zip` | Community pack | Contains `.vrma`, `.fbx` or `.vmd` files and an optional `pack.json` (image, Alive mode). |

An added animation plays once you place it in the **Alive** diagram of the animation studio (**Settings › Animations › Open animation studio**). Each one can also be turned off.

The `category` of a pack's animations (`idle`, `greeting`, `sleepy`, `talk` or `gesture`) is only used to fill the diagram the first time it is created.

The easiest way to make a pack is **Settings › Animations › Export my pack…**: give it a name and an image, choose the animations, add your Alive mode if you like, and share the `.zip`.

To make one by hand, put your files in a `.zip` with a `pack.json` at its root. See [`examples/pack-exemple/pack.json`](examples/pack-exemple/pack.json) for a template. `weight` goes from 0.2 to 3 and is used in the same way. All fields are optional. `description` and `image` (PNG, JPEG or WebP) are shown when someone imports the pack, and `alive` holds the Alive diagram: the export fills it in for you.

**Only share animations you are allowed to redistribute.** Mixamo animations can be used in your projects, but not necessarily redistributed as they are.

### Alive mode

Open the studio from **Settings › Animations › Open animation studio**, then choose **Alive** at the top. The diagram shows everything the character does:

- **Loop**: a pose she stays in, such as standing or kneeling. Its outputs are what can happen there: idle, greeting, speech and each emotion.
- **Play once**: one animation, then back to the loop, or on to another loop to change pose.
- **Random group**: several animations to choose from. On the idle output, a new random delay is drawn each time.

Drag an animation from the library into the diagram, then link it to an output. An emotion without a link only changes her face. The wallpaper, scenes that use the “Alive” pose and the OBS page all follow this diagram. **↺ Default diagram** brings back the basic one, and Ctrl+Z undoes it.

VRM 1 and VRM 0.x models are supported.

### Animation studio

Create or edit animations on your own character: IK or skeleton, hand presets, expressions, pose capture from a webcam or a video, reference audio and video, and `.vrma` export. An animation can start from the character's current pose instead of a fixed one: leave the first frames without a key. Claude can help through MCP (`npm run studio:mcp`).

## Scenes

The scene editor composes a complete wallpaper:

- **Layers**: images, videos, colours and gradients, behind or in front of the character, with blur, blend modes and mouse parallax.
- **Character positions**: several positions, each with its own zoom, rotation, pose and gaze. She looks at the mouse or at a fixed point, turning her head slightly (30° at most); the gaze distance sets how much she reacts. An animation can loop or play once and move on to the next position; each position can last a set time or stay permanently, and allow speech and greeting gestures.
- **Lighting**: ambient, key and rim lights, with presets.

**Share** creates a single `.codiescene` file. Scenes only contain data: the import rejects paths outside the scene folder and unexpected file types. Examples are in [`examples/scenes`](examples/scenes).

**Only share images, videos and animations you are allowed to distribute.**

## Multiple screens

Settings › **Wallpaper** › **Multiple screens** (on Windows, with at least two screens, not in the floating window):

- **The same scene on all screens**, or **a different scene per screen**. In the scene editor, a list picks the screen you are preparing.
- **Switch between screens**: the character plays every position of a screen, then moves on to the next one. A position set to stay permanently keeps her there. If her screen is hidden, she goes to a visible one.
- **Present on every screen**: she is shown everywhere. The voice only plays once.
- “Your current wallpaper” shows the same Windows image on every screen.

## Automatic pause

Settings › **Performance**.

| Rule | When the animation stops | Resumes |
|---|---|---|
| Fullscreen | A game or video fills the **wallpaper's** screen. | Immediately |
| Maximized window | A maximized window completely hides the wallpaper. | Immediately |
| Session | The session is locked or the PC goes to sleep. | Immediately |
| Battery (off by default) | The PC switches to battery power. | Immediately |
| GPU load | **Other** programs exceed the threshold (75% by default) for 3 s. | After 15 s below a lower threshold (25 points less) |
| Applications | An app from your list is open, in the foreground, or **using the GPU** (more than 10%). | Immediately, or after 15 s of calm for GPU use |

GPU load comes from Windows' own counters, or on Linux from `/proc` (AMD, Intel) and `nvidia-smi`, so it works with NVIDIA, AMD and Intel. The Pod connection stays open.

- After **2 minutes of pause**, the model leaves the video memory, which stays free for the game. It comes back by itself on resume.
- With multiple screens, **each one has its own pause**: a game on one leaves the other animated.
- You can always hear the character speak. On a hidden screen (game, maximized window, locked session), nothing wakes up. On a visible one, she comes back to life while speaking, as long as her model is still loaded.

## Character for OBS

1. In Settings › **Streaming**, turn on **Character for OBS (transparent background)**.
2. In OBS, add a *Browser* source with the address `http://127.0.0.1:7827/character`, for example at **1080 × 1920**.
3. Adjust the framing in the app. It is independent of the wallpaper's framing.

There is no chroma key or plugin to install. The voice stays on the PC by default; **Also play voice in OBS source** plays it in OBS too. The automatic pause doesn't affect this source.

## For contributors

Read [`CONTRIBUTING.md`](CONTRIBUTING.md#english) first. Code comments are in English; interface text is in French, as it is the translation key.

| Folder | Contents |
|---|---|
| `src/main/` | Electron main process. `main.mjs`: windows, settings, IPC, tray. `desktop.mjs`: desktop integration. `chat.mjs`, `turn-audio.mjs`, `mic.mjs`: chat and voice. `perf-*.mjs`, `performance.mjs`: automatic pause. `screen-share.mjs`, `twitch.mjs`, `platforms.mjs`, `overlay.mjs`, `obs-character.mjs`: streaming. `tool-host.mjs`, `mcp-host.mjs`, `agents.mjs`: tools and integrations. |
| `src/renderer/` | Window pages. `wallpaper.mjs` does the 3D rendering for the wallpaper, the scene editor preview and the OBS page. `alive-player.mjs` plays the Alive diagram and `motion.mjs` plays scene poses. |
| `src/packs/` | Animation packs shipped with the app (CC0): one folder per pack, with its `pack.json`, image and `.vrma` files. |
| `src/studio/` | Animation studio and its MCP server. |
| `src/shared/` | Signed Pod API client, mDNS discovery, models, translations. |
| `src/preload/preload.cjs` | `window.codie` bridge between the pages and the main process. |
| `src/storybook/` | Interface storybook with a fake Pod. |
| `src/locales/` | Translation dictionaries (`_source.json` is generated). |
| `src/vendor/three/` | `three/examples` modules copied by `npm run predist`. |
| `scripts/`, `test/`, `examples/` | Tools, tests, example pack and scenes. |

| Command | Purpose |
|---|---|
| `npm start` | Runs the app in development. |
| `npm test` | Runs the tests. |
| `npm run storybook` | Opens the real interface pages with a fake Pod. |
| `npm run studio` | Opens the animation studio on its own. |
| `npm run dist` | Builds for the current system in `dist/`: AppImage on Linux, installer on Windows. |
| `npm run i18n` | Extracts the French text and translates what is missing with a local Ollama model. |

- **Translations**: the French text is the key, as in `t('Discussion')`. Translations were made automatically, so corrections are welcome in `src/locales/`.
- **Page security**: `wallpaper.html` allows its inline import map through a sha256 hash in its CSP. Any change to the import map needs a new hash (`test/csp.test.mjs` checks it).

## Privacy

- The app only talks to your Pod on your local network, unless you turn on a streaming platform, a web MCP server or a code agent.
- Keys, tokens and the pairing credential are encrypted with Windows data protection, or the system keyring on Linux (without one the protection is weak).
- Microphone audio is only sent to the Pod while you speak.
- Photos and streaming screenshots are sent to your Pod so it can describe them.
- Subtitles and the OBS character are only served on `127.0.0.1`.

## Known issues

- Tested on Windows 11 24H2. Older versions use another desktop integration method, which has not been tested yet.
- The "maximized window" pause applies as soon as a window covers the wallpaper's screen, even if you are working on the other screen.
- Diagnostic log: `wallpaper.log` in `%APPDATA%\codie-wallpaper` (Windows) or `~/.config/codie-wallpaper` (Linux).

## License

[MIT](LICENSE). Library licenses are in [`THIRD_PARTY_NOTICES.txt`](THIRD_PARTY_NOTICES.txt). Character models, animations, images and videos belong to their respective owners.
