'use strict';

/**
 * WebSocket to WLED (/ws): WLED sends {state, info} when we connect and after
 * every change of its state (at most once per second, wled00/led.cpp).
 * Read only: commands still go over HTTP and UDP.
 *
 * Everything WLED sends is untrusted: text only, size capped, JSON.parse in a
 * try, and only an object with an object `state` is passed on.
 */

const { assertValidIp } = require('./wled-api');

const MAX_MESSAGE        = 32 * 1024;  // WLED sends about 2 KB
const CONNECT_TIMEOUT_MS = 5_000;
const PING_MS            = 30_000;     // WLED answers the text "p" with "pong"
const PONG_WAIT_MS       = 10_000;
const RETRY_S            = [5, 10, 20, 40, 60];
const STABLE_MS          = 60_000;     // open this long: the next retry starts at 5 s again

class WledSocket {

  /**
   * @param {string} ip
   * @param {object} opts
   * @param {function} opts.onState  called with the state object
   * @param {function} [opts.onInfo] called with the info object
   * @param {function} opts.onOpen
   * @param {function} opts.onClose
   * @param {function} opts.log
   * @param {object} opts.timers     { setTimeout, clearTimeout } (Homey's, so they are cleaned up)
   * @param {function} [opts.WebSocketClass] for tests; default the global WebSocket
   */
  constructor(ip, opts) {
    assertValidIp(ip);
    this._ip      = ip;
    this._o       = opts;
    this._WS      = opts.WebSocketClass || globalThis.WebSocket;
    this._ws      = null;
    this._stopped = true;
    this._open    = false;
    this._tries   = 0;
    this._openAt  = 0;
    this._timers  = new Set();
  }

  static available(WebSocketClass = globalThis.WebSocket) {
    return typeof WebSocketClass === 'function';
  }

  start() {
    if (!this._stopped) return;
    this._stopped = false;
    this._connect();
  }

  stop() {
    this._stopped = true;
    for (const t of this._timers) this._o.timers.clearTimeout(t);
    this._timers.clear();
    const ws = this._ws;
    this._ws = null;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      try { ws.close(); } catch (e) { /* already closed */ }
    }
    if (this._open) {
      this._open = false;
      this._o.onClose();
    }
  }

  _after(ms, fn) {
    const t = this._o.timers.setTimeout(() => { this._timers.delete(t); fn(); }, ms);
    this._timers.add(t);
    return t;
  }

  _clear(t) {
    if (!t) return;
    this._o.timers.clearTimeout(t);
    this._timers.delete(t);
  }

  _connect() {
    if (this._stopped) return;
    let ws;
    try {
      ws = new this._WS(`ws://${this._ip}/ws`);
    } catch (err) {
      this._o.log(`WebSocket: cannot connect (${err.message})`);
      this._retry();
      return;
    }
    this._ws = ws;
    let connectTimer = this._after(CONNECT_TIMEOUT_MS, () => this._drop(ws, 'no answer'));
    let pongTimer = null;
    let pingTimer = null;

    const ping = () => {
      pingTimer = this._after(PING_MS, () => {
        try { ws.send('p'); } catch (e) { this._drop(ws, 'send failed'); return; }
        pongTimer = this._after(PONG_WAIT_MS, () => this._drop(ws, 'no pong'));
        ping();
      });
    };

    ws.onopen = () => {
      if (ws !== this._ws) return;
      this._clear(connectTimer); connectTimer = null;
      this._open   = true;
      this._openAt = Date.now();
      this._o.log('WebSocket: open');
      this._o.onOpen();
      ping();
    };

    ws.onmessage = ev => {
      if (ws !== this._ws) return;
      this._clear(pongTimer); pongTimer = null;  // any message shows the link is alive
      const data = ev?.data;
      if (typeof data !== 'string' || data.length > MAX_MESSAGE || data === 'pong') return;
      let msg;
      try { msg = JSON.parse(data); } catch (e) { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.info && typeof msg.info === 'object' && this._o.onInfo) this._o.onInfo(msg.info);
      if (msg.state && typeof msg.state === 'object' && !Array.isArray(msg.state)) this._o.onState(msg.state);
    };

    ws.onerror = () => { /* onclose follows */ };

    ws.onclose = () => {
      if (ws !== this._ws) return;
      this._clear(connectTimer);
      this._clear(pongTimer);
      this._clear(pingTimer);
      this._closed();
    };
  }

  _drop(ws, why) {
    if (ws !== this._ws) return;
    this._o.log(`WebSocket: closing (${why})`);
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
    try { ws.close(); } catch (e) { /* already closed */ }
    for (const t of this._timers) this._o.timers.clearTimeout(t);
    this._timers.clear();
    this._closed();
  }

  _closed() {
    this._ws = null;
    if (this._open) {
      this._open = false;
      if (Date.now() - this._openAt >= STABLE_MS) this._tries = 0;
      this._o.log('WebSocket: closed');
      this._o.onClose();
    }
    this._retry();
  }

  _retry() {
    if (this._stopped) return;
    const s = RETRY_S[Math.min(this._tries, RETRY_S.length - 1)];
    this._tries++;
    this._after(s * 1000, () => this._connect());
  }

}

module.exports = { WledSocket, MAX_MESSAGE, PING_MS, PONG_WAIT_MS, CONNECT_TIMEOUT_MS, RETRY_S };
