# Overall feedback

**Status:** to discuss  
15 Dec 2026, 8:43 PM · LANDrop 0.2.18 · samsung SM-S731B · Android 17

- The media if its loaded once then it should be cashed like in preview containers it gets load again and again which looks bad as long as the app is opened and isn't killed yet then it should survive the loaded state but make sure the app performance in any means not disturbed
- it happens on grid view open and close sucks UX

<img src="shot-1.jpg" width="280">

[The app's log when this was written](log.txt)

---
**Status:** fixed · in next release (not out yet) · `b6f8134`

Photos already loaded stay in memory while the app is open; grids reopen instantly.
