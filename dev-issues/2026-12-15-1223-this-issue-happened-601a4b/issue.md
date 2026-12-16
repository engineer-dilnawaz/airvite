# This issue happened

**Status:** to discuss  
15 Dec 2026, 12:23 PM · LANDrop 0.2.18 · samsung SM-G556B · Android 16

- one of my colleague had the app running and when in morning he came this alert was showing to him and not getting closed until he killed the app why it happened and we have to fix this

<img src="shot-1.jpg" width="280">

[The app's log when this was written](log.txt)

---
**Status:** fixed · in next release (not out yet) · `a80d941`

It was macOS's "hostname in use" alert: LANDrop now announces under its own name.
