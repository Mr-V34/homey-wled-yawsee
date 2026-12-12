# YAWSEE — Manual

A short guide to the Homey app for **WLED** LED strips.

🇬🇧 [English](#english) · 🇸🇪 [Svenska](#svenska)

---

## English

### New in 2.5.0

- **WLED tells Homey itself.** A change made directly in WLED, in the WLED app, on its web page or with a button, shows in Homey within a second or two. Nothing to set up.
- **The firmware version** in the settings stays up to date after a WLED update.

### New in 2.4.0

- **Effects keep playing during a slide.** A running WLED effect stays on while the strip slides on or off.
- **Flows know about effects.** New cards: *An effect started*, *The effect stopped* and *Effect is / is not running*.
  Homey also shows *Effect running* on the device.
- **Faster sync, your choice.** Changes made directly in WLED show in Homey within 15 seconds (was 30). The new setting
  *Sync interval* sets it per strip, 5–300 seconds.
- **Smoother slides in one colour.** The first LED no longer pauses before the rest follow.

### How it works

YAWSEE talks to your WLED controller directly over your local network using WLED's
JSON API. No cloud account is needed. When the strip turns on or off, the LEDs
light up (or go dark) one by one. Turning the device on or off in Homey, or using the Slide flow cards, runs the animation.

The animation frames are sent to WLED as UDP realtime packets, which is much faster
than one web request per LED. *Receive UDP realtime* is on by default in WLED. If it
is turned off, the strip switches on and off at once, without animation.

If a WLED effect is running, it keeps playing on the lit part while the strip slides on
or off. If a WLED playlist is running, or the LEDs are set up as a 2D matrix, the strip
shows one colour during the slide instead, and the effect comes back when it is done.

A slide always runs to the end. If you press the button, or a flow asks for a slide,
while a slide is running, that is ignored. Press again when the slide is done.

### Adding a device

1. Make sure the WLED controller is on the same network as Homey.
2. In Homey, add a device and choose **YAWSEE → WLED Strip**.
3. Pick your WLED device from the list and press **Connect**.
4. Not in the list? Choose **Enter IP manually** and type its address, for example
   `192.168.1.50`.

The number of LEDs is read from WLED when you add the device.

### Device controls

| Control | What it does |
|---|---|
| **On/off** | Slides the strip on or off. |
| **Brightness** | Sets the WLED brightness. |
| **Colour / Warm–Cool** | Sets the strip colour or white temperature. A running WLED effect stops. |
| **Effect running** | Shows if the strip is on and plays a WLED effect (read only). Updated within a second or two, or within the sync interval when WLED cannot tell Homey itself. |

WLED tells Homey itself when its on/off state, brightness, colour or effect changes. If that
connection is not available, Homey checks WLED every 15 seconds instead (the *Sync interval* setting), so changes made in the WLED app or on its web page show up in Homey, and the next slide uses
the colour you picked there.

### Settings

| Setting | Default | Meaning |
|---|---|---|
| **Number of LEDs** | from WLED | Must match the real number of LEDs on the strip (1–1024). |
| **Slide speed (ms per LED)** | 25 | Time per LED step (0–500). 0 = as fast as possible. 25 ms × 40 LEDs = 1 second. |
| **Reverse direction** | off | Run the animation right to left instead of left to right. |
| **Sync interval (seconds)** | 15 | How often Homey reads the strip from WLED when WLED cannot tell Homey itself (5–300). Shorter = faster updates, more requests to WLED. |
| **WLED Firmware** | — | The WLED version (read only). |
| **IP Address** | — | The address of the device (read only). |

### Flow cards

| Type | Card | What it does |
|---|---|---|
| Action | **Slide ON** | LEDs light up one by one from start to end, then stay on. If the strip is already on, nothing happens. |
| Action | **Slide OFF** | LEDs go dark one by one from end to start, then the strip turns off. If the strip is already off, nothing lights up. |
| Action | **Set slide direction** | Left to right, or right to left. |
| Action | **Set slide speed** | Milliseconds per LED (0–500). |
| Trigger | **Sliding effect finished** | Runs when an animation is done, or when the strip switched without animation or was already on or off. Token: *Slide direction* (`on`/`off`). |
| Trigger | **An effect started** | Runs when the strip starts playing a WLED effect (not Solid). Seen within a second or two (or the sync interval). |
| Trigger | **The effect stopped** | Runs when the effect stops: back to Solid, a colour from Homey, or the strip turns off. |
| Condition | **Effect is / is not running** | True when the strip is on and plays a WLED effect. Lets a flow leave the strip alone. |

**Examples**

- *Leave an effect alone:* a flow that sets the colour temperature at sunset gets the condition
  *Effect is not running* before the action. A strip that plays an effect keeps it; the others change.
- *Do one thing on, another off:* use *Sliding effect finished* and a logic card that checks the token
  *Slide direction*: `on` after the strip slid on, `off` after it slid off.
- *React to WLED:* *An effect started* runs when someone picks an effect in the WLED app or on its web page, for example to
  dim other lamps in the room. *The effect stopped* can turn them back.

### Troubleshooting

- **Device not found during pairing:** check that WLED is powered and on the same
  network, or add it by IP address.
- **Device shows as unavailable:** Homey could not reach WLED. Check power and Wi-Fi.
  It becomes available again by itself once WLED answers.
- **The strip switches on or off without animation:** in WLED, open
  *Config → Sync Interfaces* and check that *Receive UDP realtime* is on and that the
  UDP port is not 0. Restart the YAWSEE app afterwards.
- **Nothing happens when I press during a slide:** this is on purpose. The slide
  always finishes first. Press again when it is done.
- **Animation does not cover the whole strip:** check that *Number of LEDs* matches your strip.

---

## Svenska

### Nytt i 2.5.0

- **WLED säger själv till Homey.** En ändring du gör direkt i WLED, i WLED-appen, på webbsidan eller med en knapp, syns i Homey inom en sekund eller två. Inget att ställa in.
- **Firmwareversionen** i inställningarna hålls aktuell efter en WLED-uppdatering.

### Nytt i 2.4.0

- **Effekter fortsätter under glidningen.** En WLED-effekt som är igång spelar vidare medan slingan glider på eller av.
- **Flöden vet om effekter.** Nya kort: *En effekt startade*, *Effekten stoppades* och *Effekt är / är inte igång*.
  Homey visar också *Effekt igång* på enheten.
- **Snabbare synk, som du vill ha den.** Ändringar som görs direkt i WLED syns i Homey inom 15 sekunder (förut 30). Den nya
  inställningen *Synkintervall* ställer in det per slinga, 5–300 sekunder.
- **Mjukare glidning i en färg.** Första lysdioden stannar inte längre upp innan resten följer efter.

### Så fungerar det

YAWSEE pratar direkt med din WLED-styrenhet över det lokala nätverket via WLED:s
JSON-API. Inget molnkonto behövs. När slingan tänds eller släcks gör lysdioderna det
en i taget. Animationen körs när du slår
på eller av enheten i Homey, eller när du använder Flow-korten för glidning.

Animationen skickas till WLED som UDP-realtidspaket, vilket går mycket snabbare än en
webbförfrågan per lysdiod. *Receive UDP realtime* är på som standard i WLED. Om det
är avstängt tänds och släcks slingan direkt, utan animation.

Om en WLED-effekt är igång fortsätter den att spela på den tända delen medan slingan
glider på eller av. Om en spellista körs i WLED, eller om lysdioderna är inställda som en
2D-matris, visar slingan en enda färg under glidningen, och effekten kommer tillbaka
när den är klar.

En glidning körs alltid klart. Om du trycker på knappen, eller ett flow begär en
glidning, medan en glidning pågår, ignoreras det. Tryck igen när glidningen är klar.

### Lägga till en enhet

1. Se till att WLED-styrenheten är på samma nätverk som Homey.
2. Lägg till en enhet i Homey och välj **YAWSEE → WLED-slinga**.
3. Välj din WLED-enhet i listan och tryck på **Anslut**.
4. Syns den inte i listan? Välj **Ange IP-adressen manuellt** och skriv in adressen,
   till exempel `192.168.1.50`.

Antalet lysdioder hämtas från WLED när du lägger till enheten.

### Reglage på enheten

| Reglage | Vad det gör |
|---|---|
| **På/av** | Glider på eller av slingan. |
| **Ljusstyrka** | Ställer in ljusstyrkan i WLED. |
| **Färg / Varm–Kall** | Ställer in färg eller vit färgtemperatur. En WLED-effekt som är igång stannar. |
| **Effekt igång** | Visar om slingan är tänd och kör en WLED-effekt (visas bara). Uppdateras inom en sekund eller två, eller inom synkintervallet när WLED inte kan säga till själv. |

WLED säger själv till Homey när på/av-läge, ljusstyrka, färg eller effekt ändras. Om den
anslutningen inte finns läser Homey av WLED var 15:e sekund i stället (inställningen *Synkintervall*), så
ändringar som görs i WLED-appen eller på webbsidan syns i Homey, och nästa glidning använder färgen du
valde där.

### Inställningar

| Inställning | Standard | Betydelse |
|---|---|---|
| **Antal lysdioder** | från WLED | Måste stämma med antalet lysdioder på slingan (1–1024). |
| **Glidhastighet (ms per lysdiod)** | 25 | Tid per lysdiod (0–500). 0 = så snabbt som möjligt. 25 ms × 40 lysdioder = 1 sekund. |
| **Omvänd riktning** | av | Kör animationen från höger till vänster i stället för vänster till höger. |
| **Synkintervall (sekunder)** | 15 | Hur ofta Homey läser av slingan från WLED när WLED inte kan säga till själv (5–300). Kortare = snabbare uppdatering, fler anrop till WLED. |
| **WLED-firmware** | — | WLED-versionen (visas bara). |
| **IP-adress** | — | Enhetens adress (visas bara). |

### Flow-kort

| Typ | Kort | Vad det gör |
|---|---|---|
| Åtgärd | **Glid PÅ** | Lysdioderna tänds en i taget från början till slut och lyser sedan kvar. Är slingan redan på händer ingenting. |
| Åtgärd | **Glid AV** | Lysdioderna släcks en i taget från slut till början, sedan stängs slingan av. Är slingan redan av tänds ingenting. |
| Åtgärd | **Ställ in glidriktning** | Vänster till höger, eller höger till vänster. |
| Åtgärd | **Ställ in glidhastighet** | Millisekunder per lysdiod (0–500). |
| Utlösare | **Glideffekten är klar** | Körs när en animation är klar, eller när slingan slogs på eller av utan animation eller redan var på eller av. Token: *Glidriktning* (`on`/`off`). |
| Utlösare | **En effekt startade** | Körs när slingan börjar spela en WLED-effekt (inte Solid). Syns inom en sekund eller två (eller synkintervallet). |
| Utlösare | **Effekten stoppades** | Körs när effekten slutar: tillbaka till Solid, en färg från Homey, eller slingan släcks. |
| Villkor | **Effekt är / är inte igång** | Sant när slingan är tänd och spelar en WLED-effekt. Låter ett flöde låta slingan vara. |

**Exempel**

- *Låt en effekt vara:* ett flöde som ställer in färgtemperaturen vid solnedgång får villkoret
  *Effekt är inte igång* före åtgärden. En slinga som spelar en effekt behåller den, de andra ändras.
- *En sak vid på, en annan vid av:* använd *Glideffekten är klar* och ett logikkort som kollar taggen
  *Glidriktning*: `on` när slingan har glidit på, `off` när den har glidit av.
- *Reagera på WLED:* *En effekt startade* körs när någon väljer en effekt i WLED-appen eller på webbsidan, till exempel för att
  dimma andra lampor i rummet. *Effekten stoppades* kan tända dem igen.

### Felsökning

- **Enheten hittas inte vid parkoppling:** kontrollera att WLED har ström och är på
  samma nätverk, eller lägg till den via IP-adress.
- **Enheten visas som otillgänglig:** Homey når inte WLED. Kontrollera ström och wifi.
  Den blir tillgänglig igen av sig själv när WLED svarar.
- **Slingan tänds eller släcks utan animation:** öppna *Config → Sync Interfaces* i
  WLED och kontrollera att *Receive UDP realtime* är på och att UDP-porten inte är 0.
  Starta sedan om YAWSEE-appen.
- **Inget händer när jag trycker under en glidning:** det är avsiktligt. Glidningen
  körs alltid klart först. Tryck igen när den är klar.
- **Animationen täcker inte hela slingan:** kontrollera att *Antal lysdioder* stämmer med slingan.
