import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { canAccessClinical, sessionsHiddenFrom } from "@/lib/permissions";
import { ammanToday } from "@/lib/clinicHours";
import { NO_NOTE_NEEDED, hasSoapText, isFirstSession, sessionEnd } from "@/lib/soapNote";
import { firstSessionStarts } from "@/lib/firstSessions";

// GET /api/reservations/soap-due?from=YYYY-MM-DD&to=YYYY-MM-DD
//
// The sessions on those days whose SOAP note is still unwritten, oldest
// first, each marked `due` once its booked time is over. Both days default to
// today in Amman, and `to` to `from`. Cancelled and No Show sessions never
// need a note and are left out, and so is each patient's first session
// (TJ-081). An admin gets every doctor's sessions: the SOAP Notes page
// filters by doctor itself, so its counts per doctor need no second request.
// A doctor gets only their own (user decision, 2026-12-16, TJ-081).
//
// With &count=1 it answers { due } instead: how many of them are due, for
// the menu badge and the dashboard chip, counted the same way.
//
// Admin and doctors only, like the notes themselves (canAccessClinical,
// TJ-023). A doctor is sent nothing from a day that has not opened (TJ-064).
// Patient names only: no phone numbers and no note text. (TJ-080)

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 31;

export async function GET(req: NextRequest) {
    const session = await auth();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canAccessClinical(session.user)) {
        return NextResponse.json({ error: "Not permitted to view clinical records" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const from = searchParams.get("from") ?? ammanToday();
    const to = searchParams.get("to") ?? from;
    if (!DAY.test(from) || !DAY.test(to)) {
        return NextResponse.json({ error: "from and to must be YYYY-MM-DD" }, { status: 400 });
    }
    // sessionDate is stored as UTC midnight of its day, so a range of whole
    // days is [UTC midnight of `from`, UTC midnight of the day after `to`).
    const start = new Date(from);
    const end = new Date(to);
    end.setUTCDate(end.getUTCDate() + 1);
    const days = (end.getTime() - start.getTime()) / 86_400_000;
    if (!(days >= 1 && days <= MAX_DAYS)) {
        return NextResponse.json(
            { error: `from must be a real day no later than to, at most ${MAX_DAYS} days apart` },
            { status: 400 }
        );
    }

    const countOnly = searchParams.get("count") === "1";
    const hiddenFrom = sessionsHiddenFrom(session.user);

    const reservations = await prisma.reservation.findMany({
        where: {
            sessionDate: { gte: start, lt: hiddenFrom && hiddenFrom < end ? hiddenFrom : end },
            status: { notIn: [...NO_NOTE_NEEDED] },
            ...(session.user.role === "DOCTOR" && { doctorId: session.user.id }),
        },
        select: {
            id: true,
            sessionDate: true,
            sessionTime: true,
            isTwoHours: true,
            doctorNameSnapshot: true,
            doctorColorSnapshot: true,
            patient: { select: { id: true, name: true } },
            doctor: { select: { id: true, name: true, color: true } },
            soapNote: { select: { subjective: true, objective: true, assessment: true, plan: true } },
        },
        orderBy: [{ sessionDate: "asc" }, { sessionTime: "asc" }],
    });

    const unwritten = reservations.filter((r) => !hasSoapText(r.soapNote));
    const firstStarts = await firstSessionStarts(unwritten.map((r) => r.patient.id));
    const now = new Date();
    const rows = unwritten
        .filter((r) => !isFirstSession(firstStarts, { patientId: r.patient.id, sessionTime: r.sessionTime }))
        .map((r) => ({
            id: r.id,
            sessionDate: r.sessionDate,
            sessionTime: r.sessionTime,
            isTwoHours: r.isTwoHours,
            due: sessionEnd(r.sessionTime, r.isTwoHours) <= now,
            patient: r.patient,
            doctor: r.doctor,
            doctorNameSnapshot: r.doctorNameSnapshot,
            doctorColorSnapshot: r.doctorColorSnapshot,
        }));

    if (countOnly) {
        return NextResponse.json({ due: rows.filter((r) => r.due).length });
    }
    return NextResponse.json({ rows });
}
