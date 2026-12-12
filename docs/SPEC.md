# YAWSEE: system spec

Written 2026-12-10 by B.Frank for v2.4.0. Kept out of the build by `.homeyignore`.
Sections 4.3, 4.7 and 4.8 are new in 2.4.0, 4.9 in 2.5.0; the rest describes 2.3.1 as it is.

## 1. Overview

**Goal.** A WLED strip lights up and goes dark LED by LED when it is switched from Homey. New in 2.4.0: a running
WLED effect keeps playing during the slide.

**Who decides what.** Homey decides when, and the speed and direction. The app decides how the slide is drawn.
WLED owns effects, colours and segments: the app never changes those that are already there, except the colour
(and Solid) of segment 0 when a colour is picked in Homey.

Two ways to draw a slide:

| Way | Used when | How |
|---|---|---|
| **Frames** (since 2.3.0) | Solid light, and every case where the overlay does not fit | UDP realtime frames, one per LED. WLED pauses its own drawing. |
| **Overlay** (2.4.0) | an effect runs (4.2) | A black segment on top of the effect grows or shrinks. Sent as JSON over UDP, without realtime mode, so the effect keeps running. |

## 2. File tree

| File | Responsible for |
|---|---|
| `app.js` | start |
| `drivers/wled_strip/driver.js` | pairing, discovery, flow action and condition cards |
| `drivers/wled_strip/driver.flow.compose.json` | flow cards: actions, triggers, condition |
| `drivers/wled_strip/device.js` | capabilities, slides, poll, colour sync |
| `lib/wled-api.js` | HTTP to WLED, IP validation, timeout |
| `lib/wled-udp.js` | UDP packets to WLED: realtime frames and JSON commands |
| `lib/wled-ws.js` | WebSocket from WLED: its state after every change, ping, reconnect (2.5.0) |
| `lib/color-utils.js` | colour conversion |
| `.homeycompose/capabilities/wled_effect.json` | the capability "Effect running" (2.4.0) |

Tests live outside the repo: `homey/wled/tests/` (`slide-test.js`, `overlay-test.js`, `sync-test.js`).

## 3. Data model and state

New in 2.4.0: capability `wled_effect` (boolean, read only, no insights). True = the strip is on and a WLED segment has
`fx` > 0. Devices paired under older versions get it in `onInit`. `null` until the first poll (within 15 s).
Written by `_setEffect` from: the poll (before `onoff`), the end of a slide (before `onoff`), and a colour set from Homey
(false, because that sets Solid). A state read from WLED before the latest colour from Homey (`_colorSetAt`) never gives
true. No new setting or stored value.
Flow cards for it (2.4.0, see 4.7): condition `effect_running`, triggers `effect_started` and `effect_stopped`.
Also read directly by the owner's Circadian flow script: a strip with an effect is skipped.

Setting `poll_interval_s` (2.4.0, number, whole seconds 5-300, default 15; was a fixed 30 s): how often `_poll` runs.
Devices paired before 2.4.0 get 15 in `onInit` (`setSettings`, only when the setting is `null`/missing).
Constants `POLL_DEFAULT_S = 15`, `POLL_MIN_S = 5`, `POLL_MAX_S = 300`.

2.5.0: while the WebSocket is open the poll runs every `WS_SAFETY_POLL_S = 300` s; `poll_interval_s` is used when it is
closed. Memory only: `_ws` (WledSocket or null), `_wsOpen` (boolean). Setting `firmware` (label) is now also written by
`_updateFirmware` from `/json/info` at start and from `info.ver` in every WebSocket message (only when it differs).

Settings: `num_leds` (1-1024), `slide_speed_ms` (0-500, ms per LED), `reverse` (boolean), `firmware`, `ip_address`
(labels). Store: `address` (IPv4).

Memory only, in `device.js`: `_animating` (a slide runs; new slides are ignored and the poll waits), `_stopped`
(device deleted or app stopping), `_udpEnabled`, `_udpChecked`, `_udpPort`, `_udpGamma`, `_colorSetAt`.

Constants new in 2.4.0: `OVERLAY_NAME = 'YAWSEE slide'` (segment name in WLED; how a forgotten overlay is recognised),
`OVERLAY_MIN_STEP_MS = 25` (about one WLED picture; shorter steps move several LEDs at a time).

In WLED, only during an overlay slide: one extra segment with that name, black, not selected, last in the list.

## 4. Function contracts

### 4.1 `_slide(isOn)`
1. A slide already runs: ignore. 2. Read WLED's state (error: device unavailable). 3. Already in the wanted on/off
state: no animation. 4. Check UDP if not known. 5. `_overlayPlan(state)` gives a plan: `_slideOverlay`. Otherwise
`_slideUdp`. Either returns false: post the final state without animation. 6. Set `onoff`, fire `slide_completed`.

`_slideUdp` (frames): the HTTP post `{on:true, bri, transition:0}` goes out after the first frame and is **not awaited**
inside the frame loop (2.4.0); it is awaited after the last step, before the final frame. Its error is thrown then.
Before 2.4.0 the loop waited for it, which held the first LED 100-300 ms (one HTTP reply) on a 20 ms step.

### 4.2 `_overlayPlan(state)` -> `{ id, leds }` or `null`
`null` (use frames) when any of these is true:
- `state.seg` is not a list, or `_hasEffect` is false: no active segment has `fx` > 0 (only Solid)
- a playlist runs (`state.pl` >= 0): choosing an effect for a segment stops it (WLED `json.cpp`)
- a segment has `stopY` (2D matrix)
- segment numbers or ends are not whole numbers, `id` outside 0-30, or `stop` outside 1-1024

Segments named `OVERLAY_NAME` are not counted. `id` = highest segment id + 1 (WLED appends it last, so it is drawn on
top). `leds` = highest `stop`: the overlay must cover all that is lit, whatever `num_leds` says.

### 4.3 `_slideOverlay(plan, speed, reverse, isOn, final)` -> boolean
`lit` = number of lit LEDs, counted from the start end. The overlay covers the others:
normal `start = lit, stop = leds`; reverse `start = 0, stop = leds - lit`.

- UDP not available: return false, nothing sent.
- Per LED `max(2, speed)` ms. `n = ceil(25 / that)` LEDs per step, step time = n x that. Same total time as frames.
- **On:** HTTP overlay over everything while still off -> HTTP `{on:true, bri, transition:0}` -> UDP steps `lit = n, 2n, ...`
  -> HTTP remove overlay.
- **Off:** HTTP first overlay -> UDP steps down to `lit = 0` -> HTTP `{on:false, bri, transition:0}` -> HTTP remove overlay.
- Overlay commands carry `udpn.nn = true`, so WLED does not send every step to lamps it is synced with.
- Every step holds the whole position, so a lost packet only makes one step bigger.
- UDP send error: stop stepping, mark UDP for a new check, go straight to the final HTTP commands.
- HTTP error: thrown, device unavailable (as before). The poll removes what is left.

### 4.4 `_removeOverlay(id)`
HTTP `{seg:[{id, stop:0}]}`. Harmless when the segment does not exist.

### 4.5 `_poll()`
As before. Also calls `_cleanOverlay(state)`: no slide runs and the state has a segment named `OVERLAY_NAME` ->
`_removeOverlay` (app restart or lost connection in the middle of a slide).

### 4.7 Effect flow cards (2.4.0)
- Condition `effect_running` (driver card, device argument added by Homey): true when `wled_effect` is `true`; `null` counts as
  false. Title en `Effect !{{is|is not}} running`, sv `Effekt !{{är|är inte}} igång`.
- Triggers `effect_started` / `effect_stopped` (device trigger cards, no tokens), fired by `_setEffect(running)`:
  1. `before` = current `wled_effect`. 2. Set the capability; on error log it and stop (no trigger).
  3. `before` is `null`/`undefined` (first value after pairing or the 2.4.0 update) or equal to `running`: no trigger.
  4. Otherwise `running` true fires `effect_started`, false fires `effect_stopped`. A trigger error is logged, never thrown.
- `effect_stopped` also fires when the strip turns off while an effect runs, and when a colour from Homey sets Solid
  (both make `wled_effect` false). An effect started or stopped in the WLED app is seen at the next poll (up to 15 s).

### 4.8 Sync interval (2.4.0)
- `onSettings`: `poll_interval_s` changed and not a whole number 5-300: throw `settings.poll_range` (Homey keeps the old
  value). Otherwise `_startPolling(newValue)`: settings are saved only after `onSettings` returns.
- `_startPolling(seconds = getSetting('poll_interval_s'))`: stop the old timer, start `homey.setInterval(_poll, s * 1000)`;
  `s` = `seconds` when it is a whole number 5-300, else 15. Only one timer at a time.

### 4.9 WebSocket (2.5.0)
Facts from WLED's source (v0.15.0 and main): on by default; `{state, info}` on connect and after every state change, at most
once per second (`INTERFACE_UPDATE_COOLDOWN`); text `p` -> `pong`; ESP8266 keeps 3 clients and closes the oldest.

`lib/wled-ws.js` `WledSocket(ip, {onState, onInfo, onOpen, onClose, log, timers, WebSocketClass?})`, `start()`, `stop()`,
static `available()`:
- connect `ws://<ip>/ws` (IP checked); no open in 5 s: close. Text only, max 32 KB, `JSON.parse` in try; object `info` ->
  `onInfo`, object (not array) `state` -> `onState`; anything else ignored.
- ping `p` every 30 s; no message within 10 s after a ping: close. Any message counts as alive.
- closed: `onClose` (only if it was open), reconnect after 5, 10, 20, 40, 60, 60 ... s; an open that lasted 60 s starts
  again at 5 s. `stop()`: all timers cleared, socket closed, no reconnect, never throws.

`device.js`: `_startSocket()` after the first poll timer and on a new IP (mDNS); no global `WebSocket`: log, poll only.
`onOpen` -> `_startPolling(300)`; `onClose` -> `_startPolling()` (the setting). `_onWsState(state)`: ignored while
`_animating`/`_stopped` and within `COLOR_SETTLE_MS` after a colour from Homey; else `_applyState(state, now)`, the same
code the poll uses (`_poll` = `getState` + `_applyState`). A socket error never makes the device unavailable; the poll
decides that. `onDeleted`/`onUninit` stop the socket.

### 4.6 `WledUdpSender.sendJson(ip, port, obj)`
One UDP packet with the JSON text. Same IP and port checks as frames. WLED runs it as a normal state command
(`udp.cpp`, "API over UDP", in 0.14.4, 0.15, 16 and 17-dev).

## 5. What must stay true after every change

1. Effects, colours, segments and presets made in WLED are the same after a slide as before.
2. No flash: nothing lights up between the last step and off, or before the first step of on.
3. A slide always ends in the wanted on/off state, also when UDP fails.
4. No overlay is left in WLED after a slide; after an interrupted one it is gone at the next poll.
5. Solid light slides exactly as in 2.3.1.
6. Replies from WLED are untrusted: checked before use.
7. Never more than one socket and one poll timer per device; nothing left running after delete or uninit (2.5.0).

## 6. Known limits

- In WLED 0.15 and older, effects that read back their own LEDs may look different near the edge. Not tested.
- The dim LED at the moving edge exists only in frames, not in the overlay.
- Playlists and 2D matrices use frames.
- `wled_effect` and the effect triggers follow the WLED app within about 1-2 s while the WebSocket is open, otherwise
  within one sync interval (default 15 s).
- An ESP8266 WLED keeps 3 WebSocket clients: with several WLED apps open Homey may be closed as the oldest; it reconnects
  and polls meanwhile. ESP32 limit not checked.
- A colour from Homey changes segment 0 only. If another segment has an effect, `wled_effect` is false until the next poll.
