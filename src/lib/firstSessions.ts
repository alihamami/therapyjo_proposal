import { prisma } from "@/lib/prisma";
import { NO_NOTE_NEEDED } from "@/lib/soapNote";

// Each patient's first session, which needs no SOAP note (user decision,
// 2026-12-16; see soapNote.ts). Server only: it reads the database. (TJ-081)
//
// "First" is the earliest of the patient's sessions that was not Cancelled
// or No Show, counted over everything they have booked, not just the days
// being shown. sessionTime holds the full date and time (measured
// 2026-12-16: no session's time falls on a day other than its sessionDate),
// so the earliest sessionTime is the first session. Two sessions booked at
// the same first instant (one patient, measured) both count as first.

/** When each of these patients' first session starts, in ms, by patient id. */
export async function firstSessionStarts(patientIds: number[]): Promise<Map<number, number>> {
    const ids = [...new Set(patientIds)];
    if (ids.length === 0) return new Map();
    const firsts = await prisma.reservation.groupBy({
        by: ["patientId"],
        where: { patientId: { in: ids }, status: { notIn: [...NO_NOTE_NEEDED] } },
        _min: { sessionTime: true },
    });
    const starts = new Map<number, number>();
    for (const f of firsts) {
        if (f._min.sessionTime) starts.set(f.patientId, f._min.sessionTime.getTime());
    }
    return starts;
}
