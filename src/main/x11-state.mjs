// X11 et XWayland hors KDE : demande au gestionnaire de fenêtres (norme EWMH)
// de garder la fenêtre sur le bureau (sous les autres) ou au premier plan.
import koffi from 'koffi';

let x = null;
function load() {
  if (x) return x;
  const lib = koffi.load('libX11.so.6');
  const Msg = koffi.struct('XClientMessage', {
    type: 'int', serial: 'ulong', send_event: 'int', display: 'void *', window: 'ulong', message_type: 'ulong', format: 'int',
    data: koffi.array('long', 5), pad: koffi.array('long', 12), // XEvent fait 24 longs
  });
  const api = {
    Msg,
    open: lib.func('void *XOpenDisplay(const char *name)'),
    root: lib.func('ulong XDefaultRootWindow(void *d)'),
    atom: lib.func('ulong XInternAtom(void *d, const char *name, int only)'),
    send: lib.func('int XSendEvent(void *d, ulong w, int propagate, long mask, XClientMessage *e)'),
    flush: lib.func('int XFlush(void *d)'),
  };
  const display = api.open(null);
  if (!display) throw new Error('pas de serveur X');
  return x = { ...api, display };
}

export function setStacking(win, above) {
  const { display, root, atom, send, flush } = load();
  const id = win.getNativeWindowHandle().readUInt32LE(0);
  const state = atom(display, '_NET_WM_STATE', 0);
  const message = (action, name, name2) => send(display, root(display), 0, (1 << 20) | (1 << 19), {
    type: 33 /* ClientMessage */, serial: 0, send_event: 1, display, window: id, message_type: state, format: 32,
    data: [action, atom(display, name, 0), name2 ? atom(display, name2, 0) : 0, 1, 0], pad: new Array(12).fill(0),
  });
  message(0, above ? '_NET_WM_STATE_BELOW' : '_NET_WM_STATE_ABOVE');
  message(1, above ? '_NET_WM_STATE_ABOVE' : '_NET_WM_STATE_BELOW');
  message(1, '_NET_WM_STATE_SKIP_TASKBAR', '_NET_WM_STATE_SKIP_PAGER');
  flush(display);
}
