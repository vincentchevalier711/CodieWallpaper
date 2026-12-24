// KDE Plasma sous Wayland : une application ne peut ni placer sa fenêtre ni
// choisir son niveau. Un petit script KWin le fait à sa place et renvoie (par
// HTTP sur 127.0.0.1) sa position, la souris et les fenêtres ouvertes.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { setWindows } from './linux-windows.mjs';

const NAME = 'community.codie.character';
const args = (method, ...a) => ['--session', '--print-reply=literal', '--dest=org.kde.KWin', '/Scripting', `org.kde.kwin.Scripting.${method}`, ...a.map(v => `string:${v}`)];
const kwin = (method, ...a) => new Promise((resolve, reject) => execFile('dbus-send', args(method, ...a), (e, out, err) => (e ? reject(new Error(String(err || e.message).trim())) : resolve(out))));

const script = (url, pid, title) => `import QtQuick
import org.kde.kwin

Item {
    property var me: null
    property int rev: -1
    property int tick: 0

    function windows() {
        const list = [];
        for (const w of Workspace.stackingOrder) {
            if (!w.normalWindow || w.minimized) continue;
            if (w.desktops.length && w.desktops.indexOf(Workspace.currentDesktop) < 0) continue;
            const g = w.frameGeometry, area = Workspace.clientArea(KWin.MaximizeArea, w);
            list.push({
                pid: w.pid, title: String(w.caption), app: String(w.resourceClass), active: w.active, fullscreen: w.fullScreen,
                maximized: !w.fullScreen && g.width >= area.width && g.height >= area.height,
                rect: { x: g.x, y: g.y, width: g.width, height: g.height }
            });
        }
        return list;
    }

    function apply(want) {
        me.noBorder = true;
        me.skipTaskbar = me.skipPager = me.skipSwitcher = true;
        me.onAllDesktops = true;
        me.keepAbove = want.above;
        me.keepBelow = !want.above;
        if (want.rev !== rev) {
            rev = want.rev;
            me.frameGeometry = Qt.rect(want.x, want.y, want.width, want.height);
        }
    }

    Timer {
        interval: 100; repeat: true; running: true
        onTriggered: {
            const found = Workspace.stackingOrder.find(w => w.pid === ${pid} && String(w.caption) === ${JSON.stringify(title)}) || null;
            if (found !== me) { me = found; rev = -1; }
            // Pendant un déplacement à la souris, positions plus rapprochées (physique fluide).
            interval = me && me.move ? 30 : 100;
            const g = me && rev >= 0 ? me.frameGeometry : null;
            const data = {
                cursor: { x: Workspace.cursorPos.x, y: Workspace.cursorPos.y },
                me: g ? { x: g.x, y: g.y, width: g.width, height: g.height } : null,
                rev: rev
            };
            if (tick++ % 10 === 0 && !(me && me.move)) data.windows = windows();
            const x = new XMLHttpRequest();
            x.onreadystatechange = () => { if (x.readyState === XMLHttpRequest.DONE && x.status === 200 && me) apply(JSON.parse(x.responseText)); };
            x.open("POST", ${JSON.stringify(url)});
            x.send(JSON.stringify(data));
        }
    }
}
`;

export class KwinBridge {
  // want() : { x, y, width, height, above, rev } ; onReport({ cursor, me, rev }).
  constructor({ title, want, onReport }) {
    Object.assign(this, { title, want, onReport });
    this.server = null;
  }

  async start() {
    if (this.server) return;
    const token = `/${crypto.randomBytes(18).toString('hex')}`;
    this.server = http.createServer((req, res) => {
      if (req.method !== 'POST' || req.url !== token || req.headers.host !== `127.0.0.1:${this.server.address().port}`) { res.writeHead(403).end(); return; }
      let body = '';
      req.on('data', d => { body += d; if (body.length > 1e6) req.destroy(); });
      req.on('end', () => {
        try {
          const v = JSON.parse(body);
          if (v.windows) setWindows(v.windows);
          this.onReport(v);
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(this.want()));
        } catch { res.writeHead(400).end(); }
      });
    });
    await new Promise((resolve, reject) => { this.server.once('error', reject); this.server.listen(0, '127.0.0.1', resolve); });
    // Dossier neuf à chaque lancement : KWin garde en cache les fichiers QML et
    // le contenu de leur dossier.
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codie-kwin-'));
    const file = path.join(this.dir, 'character.qml');
    fs.writeFileSync(file, script(`http://127.0.0.1:${this.server.address().port}${token}`, process.pid, this.title), { mode: 0o600 });
    await kwin('unloadScript', NAME).catch(() => {});
    await kwin('loadDeclarativeScript', file, NAME);
    await kwin('start');
  }

  // Synchrone : appelé à la fermeture de l'application.
  stop() {
    if (!this.server) return;
    try { execFileSync('dbus-send', args('unloadScript', NAME), { timeout: 5000, stdio: 'ignore' }); } catch { /* KWin fermé */ }
    if (this.dir) fs.rmSync(this.dir, { recursive: true, force: true });
  }
}
