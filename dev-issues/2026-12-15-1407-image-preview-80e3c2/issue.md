# image preview

**Status:** to discuss  
15 Dec 2026, 2:07 PM · LANDrop 0.2.18 · samsung SM-S731B · Android 17

- for nano seconds there is a placeholder shown which looks odd make sure the placehold is not that bold and matching them use an icon and shimmers
- another issue I have noticed when I copy image from landrop and paste in WhatsApp it throws error idk why but I tested in chrome and paste there the image paste but in whatsapp it gets pasted but on send it throws error alert is attached

<img src="shot-1.jpg" width="280">
<img src="shot-2.jpg" width="280">

[The app's log when this was written](log.txt)

---
**Status:** fixed · in next release (not out yet) · `e3f92a2 6535f5b`

Soft shimmer placeholder; pictures copy as a real JPEG/PNG so WhatsApp accepts the paste. Please retest.
