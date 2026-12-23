# Canon IVY 2 Print

Print 2" × 3" ZINK sticker photos directly to a **Canon IVY 2 / Canon Zoemini 2** (USB-C) mini photo printer from Chrome, ChromeOS, or Edge using the **Web Serial API over Bluetooth Classic (RFCOMM)** — no phone app, Windows software, or drivers required.

## Quick Start
1. Turn on your Canon IVY 2 and pair it in **ChromeOS / OS Bluetooth settings**.
   * *Tip:* If the printer was previously paired to another phone/device and fails to open the port (`AdapterKeyMissingDevice`), press the tiny recessed **Reset** pinhole on the IVY 2 for ~5 seconds, forget it in Bluetooth settings, and re-pair.
   * *Note:* It is normal for OS Bluetooth settings to show "disconnected" until you click **Connect Printer**.
2. Open the app in Chrome / ChromeOS / Edge (117+), click **Connect Printer**, and choose the **SPP (`00001101`)** entry for `Canon (...) Mini Printer`.
3. Drop, paste (`Ctrl+V`), or select a photo, adjust crop/zoom/effects, and click **Print Photo**.

## Features
* Direct Bluetooth RFCOMM printing via Web Serial (`navigator.serial`), 100% client-side
* 1-click reconnect to previously authorized printers + optional keep-alive ping
* Interactive 2:3 sticker preview (drag-to-pan, zoom, 90° rotation, crop-to-fill or fit-with-border)
* Canon Mini Print-style image processing (`Tone`, `Sharpen`, `Dither`)
* Live printer status (battery %, charging state, cover, paper, firmware, total prints) and Auto Power Off setting (3 / 5 / 10 min)
* Built-in raw TX/RX hex console for Bluetooth diagnostics

## Local Development & Tests
```bash
# Serve from repo root (http://localhost:8080/apps/ivy2-print/)
python -m http.server 8080

# Run protocol & effects unit tests
node --test apps/ivy2-print/tests/protocol.test.mjs
```

## Credits
Protocol commands, status parsing, and image effects are ported from [`dtgreene/ivy2`](https://github.com/dtgreene/ivy2) (MIT License — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
