# Crashed: java.lang.ClassCastException: java.lang.Long cannot be cast to java.lang.Integer

**Status:** to discuss  
15 Dec 2026, 2:51 PM · LANDrop 0.2.18 · samsung SM-S731B · Android 17

- Written down by Developer mode as the app crashed
- on thread DefaultDispatcher-worker-4
- java.lang.ClassCastException: java.lang.Long cannot be cast to java.lang.Integer
- at java.lang.Integer.compareTo(Integer.java:73)
- at rn0.compare(r8-map-id-00dcaa55ad0261fc9f60244e44cee4752814fe0fa8d73d221fb3d3fabab19432:355)
- at rn0.compare(r8-map-id-00dcaa55ad0261fc9f60244e44cee4752814fe0fa8d73d221fb3d3fabab19432:299)
- at java.util.TimSort.countRunAndMakeAscending(TimSort.java:355)
- at java.util.TimSort.sort(TimSort.java:220)
- at java.util.Arrays.sort(Arrays.java:1283)


[The app's log when this was written](log.txt)

---
**Status:** fixed · in v0.2.19 · `7203994`

Device list sort compared numbers of two types; fixed with a test. Service start fixed too.
