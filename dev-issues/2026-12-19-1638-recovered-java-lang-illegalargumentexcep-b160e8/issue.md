# Recovered: java.lang.IllegalArgumentException: Not an uncompressed P-256 point

**Status:** to discuss  
19 Dec 2026, 4:38 PM · LANDrop 0.0.0 · Google sdk_gphone64_arm64 · Android 17

- Caught by the app, which kept running
- java.lang.IllegalArgumentException: Not an uncompressed P-256 point
- at io.github.engineerdilnawaz.landrop.crypto.PairCrypto.publicKeyOf(PairCrypto.kt:85)
- at io.github.engineerdilnawaz.landrop.crypto.PairCrypto.sharedKey(PairCrypto.kt:271)
- at io.github.engineerdilnawaz.landrop.core.Paired.keyFor(Paired.kt:67)
- at io.github.engineerdilnawaz.landrop.core.Paired.sealedBody(Paired.kt:69)
- at io.github.engineerdilnawaz.landrop.core.Paired.postTyping(Paired.kt:278)
- at io.github.engineerdilnawaz.landrop.core.Paired.access$postTyping(Paired.kt:31)
- at io.github.engineerdilnawaz.landrop.core.Paired$sendTyping$1.invokeSuspend(Paired.kt:272)


[The app's log when this was written](log.txt)
