# YAWSEE — Manual

A short guide to the Homey app for **WLED** LED strips.

🇬🇧 [English](#english) · 🇸🇪 [Svenska](#svenska)

---

## English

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
| **Effect running** | Shows if the strip is on and plays a WLED effect (read only). Updated within 30 seconds. |

Homey checks the on/off state, brightness and colour on the WLED device every 30
seconds, so changes made in the WLED app show up in Homey, and the next slide uses
the colour you picked there.

### Settings

| Setting | Default | Meaning |
|---|---|---|
| **Number of LEDs** | from WLED | Must match the real number of LEDs on the strip (1–1024). |
| **Slide speed (ms per LED)** | 25 | Time per LED step (0–500). 0 = as fast as possible. 25 ms × 40 LEDs = 1 second. |
| **Reverse direction** | off | Run the animation right to left instead of left to right. |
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
| **Effekt igång** | Visar om slingan är tänd och kör en WLED-effekt (visas bara). Uppdateras inom 30 sekunder. |

Homey läser av på/av-läge, ljusstyrka och färg från WLED-enheten var 30:e sekund, så
ändringar som görs i WLED-appen syns i Homey, och nästa glidning använder färgen du
valde där.

### Inställningar

| Inställning | Standard | Betydelse |
|---|---|---|
| **Antal lysdioder** | från WLED | Måste stämma med antalet lysdioder på slingan (1–1024). |
| **Glidhastighet (ms per lysdiod)** | 25 | Tid per lysdiod (0–500). 0 = så snabbt som möjligt. 25 ms × 40 lysdioder = 1 sekund. |
| **Omvänd riktning** | av | Kör animationen från höger till vänster i stället för vänster till höger. |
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
