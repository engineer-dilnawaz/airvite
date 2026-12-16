package io.github.engineerdilnawaz.landrop.ui

import io.github.engineerdilnawaz.landrop.core.DevIssue
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class IssueFilterTest {
    private val zone = ZoneId.of("Asia/Karachi")
    private val today = LocalDate.of(2026, 12, 16)
    private fun at(day: LocalDate, hour: Int) = day.atTime(hour, 0).atZone(zone).toInstant().toEpochMilli()
    private fun issue(id: String, at: Long, status: String? = null) = DevIssue(id, id, emptyList(), emptyList(), at, uploaded = true, status = status)

    // Open is what still needs looking at: anything the owner hasn't marked, or marked with a word this version doesn't
    // know, must stay in Open rather than drop out of every filter but All.
    @Test fun unmarkedAndUnknownStatusesAreOpen() {
        assertEquals(IssueStatus.Open, statusOf(issue("a", 0)))
        assertEquals(IssueStatus.Open, statusOf(issue("b", 0, "open")))
        assertEquals(IssueStatus.Open, statusOf(issue("c", 0, "wontfix")))
        assertEquals(IssueStatus.Fixed, statusOf(issue("d", 0, "fixed")))
        assertEquals(IssueStatus.Partly, statusOf(issue("e", 0, "partly")))
        assertEquals(IssueStatus.Closed, statusOf(issue("f", 0, "closed")))
    }

    // Days are calendar days here, so "Today" means since midnight, and Last 7 days and Older split the list with
    // nothing counted in both or neither.
    @Test fun dateFiltersSplitByCalendarDay() {
        val justAfterMidnight = at(today, 0) + 60_000
        val lateYesterday = at(today.minusDays(1), 23)
        val sixDaysAgo = at(today.minusDays(6), 9)
        val sevenDaysAgo = at(today.minusDays(7), 22)
        assertEquals(true, IssueWhen.Today.has(justAfterMidnight, today, zone))
        assertEquals(false, IssueWhen.Today.has(lateYesterday, today, zone))
        for (t in listOf(justAfterMidnight, lateYesterday, sixDaysAgo, sevenDaysAgo)) {
            assertEquals(1, listOf(IssueWhen.Week, IssueWhen.Older).count { it.has(t, today, zone) })
        }
        assertEquals(true, IssueWhen.Week.has(sixDaysAgo, today, zone))
        assertEquals(true, IssueWhen.Older.has(sevenDaysAgo, today, zone))
        // A phone whose clock runs ahead still shows its issue today.
        assertEquals(true, IssueWhen.Today.has(at(today.plusDays(1), 1), today, zone))
    }

    // Grouped newest first with readable headers, so the latest issues are what the list opens on.
    @Test fun groupsByDayNewestFirst() {
        val days = issueDays(
            listOf(
                issue("old", at(LocalDate.of(2025, 12, 14), 10)),
                issue("morning", at(today, 9)),
                issue("y", at(today.minusDays(1), 12)),
                issue("evening", at(today, 20)),
                issue("dec14", at(today.minusDays(2), 8)),
            ),
            today, zone,
        )
        assertEquals(listOf("Today", "Yesterday", "14 Dec", "14 Dec 2025"), days.map { it.label })
        assertEquals(listOf("evening", "morning"), days[0].issues.map { it.id })
    }
}
