'use strict';

const Homey   = require('homey');
const wled                  = require('../../lib/wled-api');
const { assertValidIp }     = require('../../lib/wled-api');
const { hsvToRgb, ctToRgb, rgbToHsv } = require('../../lib/color-utils');
const { WledUdpSender, DEFAULT_PORT, gammaCorrect } = require('../../lib/wled-udp');
const { WledSocket } = require('../../lib/wled-ws');

// How often to poll WLED for current state: setting poll_interval_s (2.4.0)
const POLL_DEFAULT_S = 15;
const POLL_MIN_S     = 5;
const POLL_MAX_S     = 300;
// While WLED sends its changes over the WebSocket the poll is only a safety net (2.5.0)
const WS_SAFETY_POLL_S = 300;

// Worm-tail brightness as a fraction of the main color (0 = off, 1 = full)
const TAIL_BRIGHTNESS = 0.35;

// Shortest time between UDP frames, so the ESP's receive buffer keeps up
const UDP_MIN_FRAME_MS = 2;
const BLACK = [0, 0, 0];

// Slide with a running effect: name of the black segment laid over it, and the
// shortest time between two steps (about one WLED picture)
const OVERLAY_NAME = 'YAWSEE slide';
const OVERLAY_MIN_STEP_MS = 25;

// After a colour change from Homey, the poll waits this long before it reads
// the colour from WLED, so a change still on its way is not read back
const COLOR_SETTLE_MS = 5_000;

// Largest difference per channel (0–255, both colours at full brightness)
// that still counts as the same colour: covers rounding, not a real change
const COLOR_TOLERANCE = 6;

class WledStripDevice extends Homey.Device {

  // ── Lifecycle ────────────────────────────────────────────────────────────

  async onInit() {
    this.log(`Device init: "${this.getName()}" @ ${this.getStoreValue('address')}`);

    this._animating    = false;  // true while a slide runs: new slides are ignored, poll waits
    this._stopped      = false;  // set on delete/uninit: a running slide stops
    this._pollTimer    = null;
    this._udpEnabled   = false;  // true when WLED accepts UDP realtime (checked from /json/cfg)
    this._udpChecked   = false;
    this._udpPort      = DEFAULT_PORT;
    this._udpGamma     = 1;
    this._colorSetAt   = 0;      // time of the last colour change from Homey
    this._ws           = null;   // WledSocket: WLED sends its changes itself (2.5.0)
    this._wsOpen       = false;

    // UDP realtime sender: one packet per animation frame instead of one HTTP request
    this._udp = new WledUdpSender();
    try {
      this._udp.open();
    } catch (err) {
      this.log(`UDP unavailable (${err.message}), slides switch without animation`);
      this._udp = null;
    }

    // Flow trigger card handle
    this._slideDoneTrigger = this.homey.flow.getDeviceTriggerCard('slide_completed');
    this._effectStartedTrigger = this.homey.flow.getDeviceTriggerCard('effect_started');
    this._effectStoppedTrigger = this.homey.flow.getDeviceTriggerCard('effect_stopped');

    // Devices paired before 2.4.0 do not have this capability yet
    if (!this.hasCapability('wled_effect')) await this.addCapability('wled_effect').catch(this.error);

    // ── Capability listeners ────────────────────────────────────────────
    this.registerCapabilityListener('onoff', this._onOnOff.bind(this));
    this.registerCapabilityListener('dim',   this._onDim.bind(this));

    // Batch colour changes with 300 ms debounce to avoid flooding the API
    this.registerMultipleCapabilityListener(
      ['light_hue', 'light_saturation', 'light_temperature', 'light_mode'],
      this._onColor.bind(this),
      300,
    );

    // ── Settings ────────────────────────────────────────────────────────
    // Devices paired before 2.4.0 have no sync interval yet
    if (this.getSetting('poll_interval_s') == null) {
      await this.setSettings({ poll_interval_s: POLL_DEFAULT_S }).catch(this.error);
    }
    await this._applySettings();
    // Not awaited: an unreachable WLED must not delay start-up. A slide checks
    // again if this has not finished.
    this._detectUdp().catch(this.error);

    // ── Poll ────────────────────────────────────────────────────────────
    this._startPolling();
    this._startSocket();
    // Not awaited: the firmware label follows a WLED update
    wled.getInfo(this.getStoreValue('address'))
      .then(info => this._updateFirmware(info?.ver))
      .catch(err => this.log(`Firmware check failed (${err.message})`));

    await this.setAvailable();
    this.log('Device ready');
  }

  async onAdded() {
    this.log(`Device "${this.getName()}" added to Homey`);
  }

  async onDeleted() {
    this.log(`Device "${this.getName()}" removed`);
    this._stopped = true;
    this._stopPolling();
    this._stopSocket();
    this._closeUdp();
  }

  async onUninit() {
    this._stopped = true;
    this._stopPolling();
    this._stopSocket();
    this._closeUdp();
  }

  async onSettings({ oldSettings, newSettings, changedKeys }) {
    this.log('Settings changed:', changedKeys.join(', '));

    // SECURITY: clamp num_leds so a rogue value can't cause a runaway loop
    if (changedKeys.includes('num_leds')) {
      const clamped = Math.max(1, Math.min(1024, Math.round(newSettings.num_leds)));
      if (clamped !== newSettings.num_leds) {
        throw new Error(this.homey.__('settings.num_leds_range', { value: newSettings.num_leds }));
      }
    }

    if (changedKeys.includes('slide_speed_ms')) {
      const v = newSettings.slide_speed_ms;
      if (v < 0 || v > 500) throw new Error(this.homey.__('settings.speed_range'));
    }

    if (changedKeys.includes('poll_interval_s')) {
      const v = newSettings.poll_interval_s;
      if (!Number.isInteger(v) || v < POLL_MIN_S || v > POLL_MAX_S) {
        throw new Error(this.homey.__('settings.poll_range', { min: POLL_MIN_S, max: POLL_MAX_S }));
      }
      // Settings are saved after this returns: pass the new value on.
      // While the WebSocket is open the safety poll stays; the value is used when it closes.
      if (!this._wsOpen) this._startPolling(v);
    }

    this.log('Settings validated and applied');
  }

  async onRenamed(name) {
    this.log(`Device renamed to "${name}"`);
  }

  // ── mDNS discovery callbacks ─────────────────────────────────────────────

  onDiscoveryResult(result) {
    return result.id === this.getData().id;
  }

  async onDiscoveryAvailable(result) {
    try { assertValidIp(result.address); } catch (err) {
      this.error(`mDNS: ignoring invalid address "${result.address}": ${err.message}`);
      return;
    }
    this.log(`mDNS: device available at ${result.address}`);
    const moved = result.address !== this.getStoreValue('address');
    await this.setStoreValue('address', result.address);
    if (moved) this._startSocket();
    await this.setSettings({ ip_address: result.address });
    await this._detectUdp();
    await this.setAvailable();
  }

  onDiscoveryAddressChanged(result) {
    try { assertValidIp(result.address); } catch (err) {
      this.error(`mDNS: ignoring invalid address change "${result.address}": ${err.message}`);
      return;
    }
    this.log(`mDNS: IP changed to ${result.address}`);
    this.setStoreValue('address', result.address)
      .then(() => this._startSocket())
      .catch(this.error);
    this.setSettings({ ip_address: result.address }).catch(this.error);
  }

  onDiscoveryLastSeenChanged() {
    this.setAvailable().catch(this.error);
  }

  // ── Capability handlers ──────────────────────────────────────────────────

  async _onOnOff(value) {
    this.log(`onoff → ${value}`);
    if (value) {
      await this.slideOn();
    } else {
      await this.slideOff();
    }
  }

  async _onDim(value) {
    const bri = Math.round(value * 255);
    this.log(`dim → ${value} (bri ${bri})`);
    await this._wledPost({ bri, transition: 0 });
  }

  async _onColor({ light_hue, light_saturation, light_temperature, light_mode }) {
    const dim  = this.getCapabilityValue('dim') ?? 1;
    // Fall back to the current stored mode — light_mode is only present in the
    // callback when it actually changed; it's undefined when only hue/sat/ct changed.
    const mode = light_mode ?? this.getCapabilityValue('light_mode');

    let rgb;
    if (mode === 'temperature') {
      const ct = light_temperature ?? this.getCapabilityValue('light_temperature') ?? 0.5;
      rgb = ctToRgb(ct);
    } else {
      const h = light_hue        ?? this.getCapabilityValue('light_hue')        ?? 0;
      const s = light_saturation ?? this.getCapabilityValue('light_saturation') ?? 1;
      // V=1 always: pure hue at full value. WLED's global bri (set by _onDim)
      // controls actual brightness — same approach as ctToRgb.
      rgb = hsvToRgb(h, s, 1);
    }

    this.log(`color → RGB [${rgb}] mode=${mode}`);
    this._colorSetAt = Date.now();
    try {
      await this._wledPost({
        bri: Math.round(dim * 255),
        transition: 0,
        // Only the primary colour of segment 0, shown as Solid. Its bounds,
        // its other colours and any other segments set in WLED stay as they are.
        seg: [{ id: 0, col: [rgb], fx: 0 }],
      });
      await this._setEffect(false); // now Solid
    } finally {
      this._colorSetAt = Date.now();
    }
  }

  // ── Sliding effect (worm/snake) ───────────────────────────────────────────
  //
  // The animation is sent to WLED as UDP realtime frames, one frame per LED
  // step. The lit part grows (on) or shrinks (off) from the start of the
  // strip (the end if reversed), with one dim LED at the moving edge
  // (TAIL_BRIGHTNESS). WLED pauses its own rendering while frames arrive.
  // The final state is set over HTTP behind the frames, and the last packet
  // ends realtime mode at once, so WLED shows that state without a jump.
  // Only on/off and brightness are set: segments, effects and colours made
  // in WLED stay as they are. The frames use WLED's current colour.
  //
  // When an effect runs in WLED the slide is drawn another way, so the effect
  // keeps playing: see _slideOverlay.
  //
  // A slide always runs to the end. A request (button or flow) that comes in
  // while a slide is running is ignored. Without UDP realtime (off in WLED,
  // port 0, or a socket error) the strip switches on or off at once.

  async slideOn() {
    await this._slide(true);
  }

  async slideOff() {
    await this._slide(false);
  }

  async _slide(isOn) {
    const name = isOn ? 'slideOn' : 'slideOff';
    if (this._animating) {
      this.log(`${name}: ignored, a slide is running`);
      return;
    }
    this._animating = true;

    try {
      const reverse = this.getSetting('reverse') || false;
      const { leds, speed, color: homeyColor } = this._effectParams();
      // WLED has the newest colour: a change in the WLED app reaches Homey
      // only at the next poll
      const started = Date.now();
      const state = await wled.getState(this.getStoreValue('address'));
      const color = this._wledColor(state) ?? homeyColor;
      const bri   = Math.round((this.getCapabilityValue('dim') ?? 1) * 255);
      const full  = { on: true, bri, transition: 0 };
      const final = isOn ? full : { ...full, on: false };

      if (state?.on === isOn) {
        // Already on/off in WLED: the animation would only flash the strip
        // (off lights it all and clears it, on blacks it out and fills it)
        this.log(`${name}: already ${isOn ? 'on' : 'off'} in WLED, no animation`);
      } else {
        if (!this._udpChecked) await this._detectUdp();
        const plan = this._overlayPlan(state);
        const animated = plan
          ? await this._slideOverlay(plan, speed, reverse, isOn, final)
          : await this._slideUdp(leds, speed, color, reverse, isOn, full, final);
        if (this._stopped) return;
        if (!animated) {
          this.log(`${name}: no UDP realtime, switching without animation`);
          await this._wledPost(final);
        }
      }

      await this._setEffect(isOn && this._hasEffect(state) && this._colorSetAt < started);
      await this.setCapabilityValue('onoff', isOn).catch(this.error);
      this.log(`${name}: complete (${reverse ? 'reverse' : 'forward'})`);
      await this._slideDoneTrigger.trigger(this, { direction: isOn ? 'on' : 'off' }, {});

    } catch (err) {
      if (this._stopped) return;
      this.error(`${name} failed:`, err.message);
      await this.setUnavailable(this.homey.__('errors.offline_reason', { reason: err.message }));
    } finally {
      this._animating = false;
    }
  }

  // Runs the slide as UDP frames. Returns true when it was shown (the final
  // state is then already set), false when UDP is not available or a send
  // failed. HTTP errors are thrown: WLED itself is unreachable.

  async _slideUdp(leds, speed, color, reverse, isOn, full, final) {
    const udp = this._udp;
    if (!udp || !this._udpEnabled) return false;

    const ip    = this.getStoreValue('address');
    const port  = this._udpPort;
    const delay = Math.max(UDP_MIN_FRAME_MS, speed);
    // WLED gamma-corrects segment colours but not UDP pixels: do it here so
    // the frames match the colour WLED shows when realtime mode ends.
    const lit   = gammaCorrect(color, this._udpGamma);
    const tip   = gammaCorrect(color.map(c => Math.round(c * TAIL_BRIGHTNESS)), this._udpGamma);
    const at    = k => (reverse ? leds - 1 - k : k);   // LED index of the k-th LED from the start end
    // On starts dark and fills up; off starts full and clears from the far end
    const frame = Array.from({ length: leds }, () => (isOn ? BLACK : lit));
    const send  = () => udp.sendFrame(ip, port, frame).catch(err => { err.udp = true; throw err; });

    let posted = null;   // the HTTP post of `full`, sent after the first frame
    let postErr = null;
    try {
      for (let step = 0; step < leds; step++) {
        if (this._stopped) return true;
        const k = isOn ? step : leds - 1 - step;
        if (step > 0) frame[at(isOn ? k - 1 : k + 1)] = isOn ? lit : BLACK;
        frame[at(k)] = tip;
        await Promise.all([send(), this._sleep(delay)]);
        // After the first frame WLED is in realtime mode, so setting the
        // state now does not show on the strip yet. It is set to on even for
        // a slide off, so the frames are visible when the strip was off.
        // Not awaited here: one HTTP reply takes 100-300 ms, and waiting for
        // it held the first LED that long (seen on Kaffebanken, 20 ms steps).
        if (!posted) posted = this._wledPost(full).catch(err => { postErr = err; });
      }
      await posted;
      if (postErr) throw postErr;
      if (this._stopped) return true;
      frame[at(isOn ? leds - 1 : 0)] = isOn ? lit : BLACK;
      await send();
      if (!isOn) await this._wledPost(final);
      await udp.exitRealtime(ip, port);
      this.log(`slide (UDP): ${isOn ? 'on' : 'off'}, ${leds} LEDs, ${delay} ms per step`);
      return true;

    } catch (err) {
      if (this._stopped) return true;
      if (!err.udp) throw err;
      // A UDP send error is local (socket closed or network down on Homey)
      this.error('slide (UDP) failed:', err.message);
      await udp.exitRealtime(ip, port).catch(() => {});
      this._udpEnabled = false;
      this._udpChecked = false;  // check again on the next slide or poll
      return false;
    }
  }

  // Decides whether the slide can be drawn over a running effect. Returns the
  // number for the extra segment and the strip length, or null: use frames.
  // SECURITY: untrusted WLED response, only whole numbers in range are used
  _overlayPlan(state) {
    const segs = (Array.isArray(state?.seg) ? state.seg : []).filter(s => s?.n !== OVERLAY_NAME);
    const int  = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
    if (!segs.length || !segs.every(s => int(s?.id, 0, 30) && int(s.stop, 1, 1024))) return null;
    if (!this._hasEffect({ seg: segs })) return null;       // only Solid
    if (state.pl >= 0) return null;                         // the extra segment would stop a playlist
    if (segs.some(s => s.stopY !== undefined)) return null; // 2D matrix
    return {
      id:   Math.max(...segs.map(s => s.id)) + 1,           // last in the list is drawn on top
      leds: Math.max(...segs.map(s => s.stop)),
    };
  }

  // Slide while an effect runs: a black segment on top of the effect shrinks
  // (on) or grows (off). Steps go as JSON over UDP, which does not pause the
  // effect. The first and last commands go over HTTP, so a lost step can
  // never leave the strip in the wrong state. Returns false when UDP is not
  // available (nothing is sent). HTTP errors are thrown.
  async _slideOverlay({ id, leds }, speed, reverse, isOn, final) {
    const udp = this._udp;
    if (!udp || !this._udpEnabled) return false;

    const ip      = this.getStoreValue('address');
    const port    = this._udpPort;
    const perLed  = Math.max(UDP_MIN_FRAME_MS, speed);
    const perStep = Math.ceil(OVERLAY_MIN_STEP_MS / perLed); // LEDs per step
    // The overlay covers every LED except the first `lit` from the start end.
    // nn: WLED does not pass the step on to lamps it is synced with.
    const overlay = lit => ({
      tt:   0,
      udpn: { nn: true },
      seg:  [{
        id, n: OVERLAY_NAME,
        start: reverse ? 0 : lit, stop: reverse ? leds - lit : leds,
        grp: 1, spc: 0, of: 0, on: true, frz: false, bri: 255, bm: 0,
        fx: 0, col: [BLACK, BLACK, BLACK], sel: false, rev: false, mi: false,
      }],
    });

    const steps = []; // number of lit LEDs after each step
    for (let k = perStep; k < leds; k += perStep) steps.push(isOn ? k : leds - k);
    if (!isOn) steps.push(0);

    if (isOn) {
      // Cover the strip while it is still off, so nothing flashes
      await this._wledPost(overlay(0));
      await this._wledPost(final);
    } else {
      await this._wledPost(overlay(steps.shift()));
    }

    try {
      for (const lit of steps) {
        await this._sleep(perLed * perStep);
        if (this._stopped) return true;
        await udp.sendJson(ip, port, overlay(lit));
      }
    } catch (err) {
      if (this._stopped) return true;
      // Local send error: skip the rest, the commands below set the final state
      this.error('slide (overlay) failed:', err.message);
      this._udpEnabled = false;
      this._udpChecked = false; // check again on the next slide or poll
    }
    await this._sleep(perLed * perStep);
    if (this._stopped) return true;

    if (!isOn) await this._wledPost(final); // off first, so the effect does not show
    await this._removeOverlay(id);
    this.log(`slide (overlay): ${isOn ? 'on' : 'off'}, ${leds} LEDs, ${perStep} per ${perLed * perStep} ms`);
    return true;
  }

  async _removeOverlay(id) {
    await this._wledPost({ seg: [{ id, stop: 0 }] });
  }

  // Read from WLED whether UDP realtime is on, its port, and the colour gamma
  // it uses for normal output (cfg.cpp: gc.col > 1 enables it, gc.val is the
  // exponent, valid range 1–3). If WLED gamma-corrects UDP itself (no-gc
  // false), we must not do it twice.
  async _detectUdp() {
    const ip = this.getStoreValue('address');
    if (!ip || !this._udp) return;
    try {
      const cfg  = await wled.getConfig(ip);
      // Untrusted input: only accept an explicit false / valid numbers
      // WLED does not listen for UDP at all when its port is 0 (wled.cpp)
      const rawPort = cfg?.if?.sync?.port0;
      const port    = rawPort === undefined ? DEFAULT_PORT : Number(rawPort);
      const portOk  = Number.isInteger(port) && port > 0 && port < 65536;
      this._udpEnabled = cfg?.if?.live?.en !== false && portOk;
      this._udpPort    = portOk ? port : DEFAULT_PORT;
      const gcCol = Number(cfg?.light?.gc?.col);
      const gcVal = Number(cfg?.light?.gc?.val);
      const wledDoesUdpGamma = cfg?.if?.live?.['no-gc'] === false;
      this._udpGamma = (!wledDoesUdpGamma && gcCol > 1 && gcVal > 1 && gcVal <= 3) ? gcVal : 1;
      this._udpChecked = true;
      this.log(this._udpEnabled
        ? `UDP realtime: on (port ${this._udpPort}, gamma ${this._udpGamma})`
        : 'UDP realtime: off in WLED (or port 0), slides switch without animation');
    } catch (err) {
      this._udpEnabled = false;
      this.log(`UDP check failed (${err.message}), will check again`);
    }
  }

  _closeUdp() {
    if (this._udp) {
      this._udp.close();
      this._udp = null;
    }
  }

  // ── Polling ──────────────────────────────────────────────────────────────

  // seconds: the new value from onSettings; otherwise the saved setting.
  // Anything that is not a whole number 5-300 gives the default 15.
  _startPolling(seconds = this.getSetting('poll_interval_s')) {
    this._stopPolling();
    const s = Number.isInteger(seconds) && seconds >= POLL_MIN_S && seconds <= POLL_MAX_S ? seconds : POLL_DEFAULT_S;
    this._pollTimer = this.homey.setInterval(this._poll.bind(this), s * 1000);
  }

  _stopPolling() {
    if (this._pollTimer) {
      this.homey.clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
  }

  async _poll() {
    if (this._animating) return; // don't overwrite state mid-animation
    const started = Date.now();
    try {
      const ip    = this.getStoreValue('address');
      const state = await wled.getState(ip);
      if (!this._udpChecked) await this._detectUdp();
      await this._applyState(state, started);
    } catch (err) {
      this.error('Poll failed:', err.message);
      await this.setUnavailable(this.homey.__('errors.offline_reason', { reason: err.message }));
    }
  }

  // ── WebSocket (2.5.0) ────────────────────────────────────────────────────

  // (Re)starts the socket for the current address. Without a WebSocket in the
  // runtime the app keeps polling, as before 2.5.0.
  _startSocket() {
    this._stopSocket();
    if (this._stopped) return;
    if (!WledSocket.available()) {
      this.log('WebSocket not available, polling only');
      return;
    }
    try {
      this._ws = new WledSocket(this.getStoreValue('address'), {
        onState: state => this._onWsState(state),
        onInfo:  info => this._updateFirmware(info?.ver),
        onOpen:  () => { this._wsOpen = true;  this._startPolling(WS_SAFETY_POLL_S); },
        onClose: () => { this._wsOpen = false; if (!this._stopped) this._startPolling(); },
        log:     msg => this.log(msg),
        timers:  { setTimeout: (f, ms) => this.homey.setTimeout(f, ms), clearTimeout: t => this.homey.clearTimeout(t) },
      });
      this._ws.start();
    } catch (err) {
      this.error('WebSocket start failed:', err.message);
      this._ws = null;
    }
  }

  _stopSocket() {
    const ws = this._ws;
    this._ws = null;
    if (ws) ws.stop();
  }

  // A state WLED sent by itself. Same handling as a poll, except right after a
  // colour from Homey: a message WLED made before it must not bring the old
  // colour or effect back.
  async _onWsState(state) {
    if (this._animating || this._stopped) return;
    if (Date.now() - this._colorSetAt < COLOR_SETTLE_MS) return;
    await this._applyState(state, Date.now())
      .catch(err => this.error('WebSocket state failed:', err.message));
  }

  // Keeps the read-only firmware label true after a WLED update
  async _updateFirmware(ver) {
    if (ver === undefined || ver === null) return;
    const label = String(ver).slice(0, 32).replace(/[<>&"']/g, '');
    if (!label || label === this.getSetting('firmware')) return;
    this.log(`WLED firmware: ${label}`);
    await this.setSettings({ firmware: label }).catch(this.error);
  }

  // A WLED state, from the poll or the WebSocket, shown in Homey.
  // SECURITY: untrusted WLED response
  async _applyState(state, started) {
    if (this._animating) return;
    // Before onoff: a flow that sees the strip is on also sees the effect
    await this._setEffect(Boolean(state.on) && this._hasEffect(state) && this._colorSetAt < started);
    await this.setCapabilityValue('onoff', Boolean(state.on));
    // SECURITY: clamp bri from untrusted WLED response to valid 0-255 range
    const bri = Math.max(0, Math.min(255, Number(state.bri) || 128));
    await this.setCapabilityValue('dim', bri / 255);
    await this._syncColor(state, started)
      .catch(err => this.error('Colour sync failed:', err.message));
    await this._cleanOverlay(state);
    await this.setAvailable();
  }

  // Removes an overlay left in WLED by an interrupted slide (app restart)
  async _cleanOverlay(state) {
    const left = (Array.isArray(state?.seg) ? state.seg : []).find(s => s?.n === OVERLAY_NAME);
    if (this._animating || !left || !Number.isInteger(left.id)) return;
    this.log('removing an overlay left by an interrupted slide');
    await this._removeOverlay(left.id);
  }

  // Follow a colour set in the WLED app. While WLED shows the colour Homey
  // has, nothing changes, so a warm white set in Homey keeps its mode.
  async _syncColor(state, pollStarted) {
    if (this._animating) return;
    // A colour change from Homey may still be on its way to WLED
    if (this._colorSetAt >= pollStarted - COLOR_SETTLE_MS) return;

    const rgb = this._wledColor(state);
    if (!rgb || sameColor(rgb, this._effectParams().color)) return;

    const { h, s } = rgbToHsv(...rgb);
    this.log(`colour changed in WLED → RGB [${rgb}]`);
    await this.setCapabilityValue('light_hue', h);
    await this.setCapabilityValue('light_saturation', s);
    await this.setCapabilityValue('light_mode', 'color');
  }

  // ── Internals ────────────────────────────────────────────────────────────

  // True when a segment in WLED has an effect that is not Solid (fx 0)
  _hasEffect(state) {
    const segs = Array.isArray(state?.seg) ? state.seg : [];
    return segs.some(s => Number.isInteger(s?.fx) && s.fx > 0);
  }

  // Shown in Homey, so flows can leave a strip alone while an effect runs.
  // A colour set from Homey stops the effect: callers check _colorSetAt, so a
  // state read before that colour does not bring the effect back.
  // Fires effect_started / effect_stopped on a real change only: not for the
  // first value (null after pairing or the update) and not for the same value.
  async _setEffect(running) {
    const before = this.getCapabilityValue('wled_effect');
    try {
      await this.setCapabilityValue('wled_effect', running);
    } catch (err) {
      this.error('wled_effect:', err.message);
      return;
    }
    if (before === null || before === undefined || before === running) return;
    const card = running ? this._effectStartedTrigger : this._effectStoppedTrigger;
    await card?.trigger(this).catch(err => this.error('Effect trigger failed:', err.message));
  }

  // Primary colour of segment 0 from a WLED state reply, or null.
  // SECURITY: untrusted WLED response, accept only three integers 0-255
  _wledColor(state) {
    // By id, not list position: WLED lists only active segments
    const segs = Array.isArray(state?.seg) ? state.seg : [];
    const col  = segs.find(s => s?.id === 0)?.col?.[0];
    if (!Array.isArray(col) || col.length < 3) return null;
    const rgb = col.slice(0, 3).map(Number);
    if (!rgb.every(c => Number.isInteger(c) && c >= 0 && c <= 255)) return null;
    if (rgb[0] + rgb[1] + rgb[2] === 0) return null; // black says nothing about the colour
    return rgb;
  }

  _effectParams() {
    const s          = this.getSettings();
    // SECURITY: fallback to safe defaults if settings are NaN/undefined
    const rawLeds    = Number(s.num_leds);
    const leds       = Number.isFinite(rawLeds) ? Math.max(1, Math.min(1024, Math.round(rawLeds))) : 20;
    const rawSpeed   = Number(s.slide_speed_ms);
    const speed      = Number.isFinite(rawSpeed) ? Math.max(0, Math.min(500, Math.round(rawSpeed))) : 25;

    // Resolve current color from capabilities
    const mode = this.getCapabilityValue('light_mode');
    let color;
    if (mode === 'temperature') {
      color = ctToRgb(this.getCapabilityValue('light_temperature') ?? 0.5);
    } else {
      color = hsvToRgb(
        this.getCapabilityValue('light_hue')        ?? 0,
        this.getCapabilityValue('light_saturation') ?? 1,
        1,  // V=1; WLED bri handles actual brightness
      );
    }

    return { leds, speed, color };
  }

  async _wledPost(payload) {
    const ip = this.getStoreValue('address');
    return wled.setState(ip, payload);
  }

  async _applySettings() {
    // Expose IP label on settings page (read-only cosmetic)
    const ip = this.getStoreValue('address');
    if (ip) await this.setSettings({ ip_address: ip }).catch(() => {});
  }

  _sleep(ms) {
    return new Promise(resolve => this.homey.setTimeout(resolve, ms));
  }

}

// Brightness is set by dim, not by the colour: compare both at full brightness
function sameColor(a, b) {
  const full = c => { const max = Math.max(...c) || 1; return c.map(x => x * 255 / max); };
  const fa = full(a);
  const fb = full(b);
  return fa.every((x, i) => Math.abs(x - fb[i]) <= COLOR_TOLERANCE);
}

module.exports = WledStripDevice;
