package io.github.engineerdilnawaz.landrop.core

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SurviveTest {
    /**
     * Rule one is that the app never crashes. Background work that throws (the v0.2.18 sort after a Wi-Fi switch did)
     * must not reach the thread's uncaught-exception handler, which is what closes an Android app, and the work after
     * it must still run.
     */
    @Test
    fun aFailingBackgroundTaskNeitherClosesTheAppNorStopsTheRest() = runBlocking {
        var fatal: Throwable? = null
        val before = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { _, e -> fatal = e }
        try {
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1) + Survive)
            scope.launch { throw ClassCastException("java.lang.Long cannot be cast to java.lang.Integer") }.join()
            var after = false
            scope.launch { after = true }.join()
            assertNull(fatal)
            assertTrue(after)
        } finally {
            Thread.setDefaultUncaughtExceptionHandler(before)
        }
    }
}
