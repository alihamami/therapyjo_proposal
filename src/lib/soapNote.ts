// What counts as a written SOAP note, and when a session's note falls due.
// Shared by the SOAP Notes page's endpoint and the schedule card's "No note"
// marker, so the two can never disagree. (TJ-080)
//
// Live data, 2026-12-15: staff do not move a session past Scheduled (no
// session had ever been Checked Out), so a note falls due when the session's
// booked time is over, not on a status. Cancelled and No Show sessions never
// need one.

/** The four boxes of a SOAP note, as the endpoints select them. */
export type SoapText = {
    subjective: string | null;
    objective: string | null;
    assessment: string | null;
    plan: string | null;
} | null;

/** Statuses whose session never needs a note. */
export const NO_NOTE_NEEDED = ["CANCELLED", "NO_SHOW"] as const;

/**
 * Has this note been written? Text in any of its four boxes counts; blank
 * space does not, and neither does the injury place. The same test as
 * hasSoap on the admin patient file.
 */
export function hasSoapText(note: SoapText | undefined): boolean {
    return !!note && [note.subjective, note.objective, note.assessment, note.plan].some((v) => !!v?.trim());
}

/** When a session's booked time ends: one hour after it starts, or two. */
export function sessionEnd(sessionTime: Date | string, isTwoHours: boolean): Date {
    return new Date(new Date(sessionTime).getTime() + (isTwoHours ? 120 : 60) * 60 * 1000);
}

/** Is this session's note due: still unwritten once its booked time is over? */
export function isNoteDue(
    session: { status: string; sessionTime: Date | string; isTwoHours: boolean },
    note: SoapText | undefined,
    now: Date = new Date()
): boolean {
    if ((NO_NOTE_NEEDED as readonly string[]).includes(session.status)) return false;
    if (hasSoapText(note)) return false;
    return sessionEnd(session.sessionTime, session.isTwoHours) <= now;
}
