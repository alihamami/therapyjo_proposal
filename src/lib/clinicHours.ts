// When a session may start. Any hour of the day is allowed: since TJ-078
// (user decision, 2026-12-14) a session may begin before the clinic opens or
// end after it closes, and the calendar widens its hour rows to show it
// (computeHourRange in src/app/components/Calendar.tsx). Two things are still
// refused, so neither reaches the database as a bad row or a 500:
//   - a time that is not a real "HH:MM" clock time, and
//   - a session that would run past midnight into the next day, which the
//     one-day calendar cannot draw.
//
// Checked as plain numbers before any Date is constructed: sessionTime arrives
// as "HH:MM" and the server runs TZ=Asia/Amman while the browser does not, so
// parsing first would make this check disagree with itself for any staff
// member outside Amman. (TJ-042a; extracted here by TJ-047a so that every
// booking write path refuses in the same words.)
//
// Not to be confused with src/lib/workingHours.ts, which parses a *doctor's*
// personal hours from User.workingHours.

export type SessionTimeResult = { ok: true } | { ok: false; error: string };

/**
 * Checks an "HH:MM" start for a session of the given length: a real clock
 * time, and an end no later than midnight.
 */
export function checkSessionTime(
    sessionTime: unknown,
    isTwoHours: boolean
): SessionTimeResult {
    // Two-digit hour 00–23 and two-digit minute 00–59: what <input type="time">
    // sends. The old /^(\d{1,2}):(\d{2})$/ let "9:00" through to an Invalid
    // Date, and relied on the 07:00–19:00 window to stop "99:99".
    const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(sessionTime));
    if (!timeMatch) {
        return { ok: false, error: "sessionTime must be in HH:MM format" };
    }
    const startMinutes = Number(timeMatch[1]) * 60 + Number(timeMatch[2]);
    const endMinutes = startMinutes + (isTwoHours ? 120 : 60);
    if (endMinutes > 24 * 60) {
        return {
            ok: false,
            error: `A ${isTwoHours ? "two-hour" : "one-hour"} session must start by ${isTwoHours ? "22:00" : "23:00"} so that it ends by midnight.`,
        };
    }
    return { ok: true };
}

// When each day's schedule opens to doctors, in Amman time. Before it a doctor
// sees every day up to yesterday; from it, today as well; no later day, ever.
// Admin and secretary see every day at any time (sessionsHiddenFrom in
// src/lib/permissions.ts). User decision, 2026-10-26: 09:30, although a
// session may start earlier, at any hour since TJ-078. (TJ-064)
export const SCHEDULE_OPEN_HOUR = 9;
export const SCHEDULE_OPEN_MINUTE = 30;
export const SCHEDULE_OPEN_LABEL = "9:30 AM";

/**
 * The first calendar day, as "YYYY-MM-DD", that a doctor may not see yet.
 *
 * Read in Asia/Amman explicitly rather than from the process timezone, as
 * src/instrumentation.ts asks of every new "today" boundary, so the server
 * and a doctor's browser agree wherever either one runs.
 */
export function firstHiddenScheduleDay(now: Date = new Date()): string {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Amman",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
    }).formatToParts(now);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    const opened =
        get("hour") * 60 + get("minute") >= SCHEDULE_OPEN_HOUR * 60 + SCHEDULE_OPEN_MINUTE;
    // Date.UTC rolls the 32nd into the next month, and December into January.
    const day = new Date(Date.UTC(get("year"), get("month") - 1, get("day") + (opened ? 1 : 0)));
    return day.toISOString().split("T")[0];
}

/**
 * Today's date in Amman, as "YYYY-MM-DD", read the same way, so the server
 * and every browser agree on it. (todayISO() in DayHeader.tsx is the UTC
 * date, which still reads yesterday from midnight to 03:00 in Amman.)
 * (TJ-080)
 */
export function ammanToday(now: Date = new Date()): string {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Amman",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(now);
}
