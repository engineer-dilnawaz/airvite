# Crashed: java.lang.RuntimeException: Unable to start service io.github.engineerdilnawaz.landrop.LanDropService@3e73fce with null

**Status:** to discuss  
15 Dec 2026, 2:51 PM · LANDrop 0.2.18 · samsung SM-S731B · Android 17

- Written down by Developer mode as the app crashed
- on thread main
- java.lang.RuntimeException: Unable to start service io.github.engineerdilnawaz.landrop.LanDropService@3e73fce with null
- at android.net.Uri$$ExternalSyntheticBUOutline0.m(D8$$SyntheticClass:0)
- at android.app.ActivityThread.handleServiceArgs(ActivityThread.java:6566)
- at android.app.ActivityThread.-$$Nest$mhandleServiceArgs(ActivityThread.java:0)
- at android.app.ActivityThread$H.handleMessage(ActivityThread.java:3190)
- at android.os.Handler.dispatchMessageImpl(Handler.java:142)
- at android.os.Handler.dispatchMessage(Handler.java:125)


[The app's log when this was written](log.txt)

---
**Status:** fixed · in v0.2.19 · `7203994`

Device list sort compared numbers of two types; fixed with a test. Service start fixed too.
