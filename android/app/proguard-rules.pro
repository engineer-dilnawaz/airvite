# Rules for the release build's shrinker (R8). Each says why it's needed.

# Ktor asks the desktop JVM whether a debugger is attached (java.lang.management). Android has no such classes and
# that check never runs on a phone.
-dontwarn java.lang.management.**
