"use client";

// The SOAP Notes page (TJ-080; decided 2026-12-15 against the planner's
// mockup: 2A, 3A, 5A, 6A, 7A). One day's sessions whose SOAP note is still
// unwritten: Due first (the booked time is over), grouped by doctor, then the
// rest of the day under Later. A row of doctor chips, each with its count,
// shows everyone or one doctor. A doctor opens on their own sessions and can
// write only those; a colleague's open read-only (TJ-062). A line under the
// day counts the notes still missing from the 7 days before it and opens
// them. Mounted by /admin/soap-notes and /doctor/soap-notes; the styles are
// the .staff-soap-* rules in globals.css, the header reuses .staff-day-*.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { CircleCheck, PenLine } from "lucide-react";
import DatePickerPopover from "@/app/components/DatePickerPopover";
import { formatDay, shiftDay } from "@/app/components/DayHeader";
import StaffEmpty from "@/app/components/StaffEmpty";
import StaffSkeleton from "@/app/components/StaffSkeleton";
import { SCHEDULE_OPEN_LABEL, ammanToday } from "@/lib/clinicHours";
import { sessionsHiddenFrom } from "@/lib/permissions";
import { sessionEnd } from "@/lib/soapNote";

interface DueRow {
    id: number;
    sessionDate: string;
    sessionTime: string;
    isTwoHours: boolean;
    due: boolean;
    patient: { id: number; name: string };
    doctor: { id: string; name: string; color: string | null } | null;
    doctorNameSnapshot: string | null;
    doctorColorSnapshot: string | null;
}

interface Doctor {
    id: string;
    name: string;
    color: string | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

// A hard-deleted doctor's sessions keep their name in a snapshot (TJ-025);
// group them by that name, never with a live doctor.
const doctorKey = (r: DueRow) => r.doctor?.id ?? `deleted:${r.doctorNameSnapshot ?? ""}`;
const doctorName = (r: DueRow) => r.doctor?.name ?? r.doctorNameSnapshot ?? "Deleted doctor";
const doctorColor = (r: DueRow) => r.doctor?.color ?? r.doctorColorSnapshot ?? undefined;

const clock = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const timeRange = (r: DueRow) => `${clock(new Date(r.sessionTime))} – ${clock(sessionEnd(r.sessionTime, r.isTwoHours))}`;

/** "45 min ago", "3 h 10 min ago", "2 d ago". */
function endedAgo(r: DueRow, now: Date) {
    const minutes = Math.max(0, Math.floor((now.getTime() - sessionEnd(r.sessionTime, r.isTwoHours).getTime()) / 60000));
    if (minutes < 1) return "Just now";
    if (minutes < 60) return `${minutes} min ago`;
    if (minutes < 24 * 60) {
        const h = Math.floor(minutes / 60);
        const m = minutes % 60;
        return m ? `${h} h ${m} min ago` : `${h} h ago`;
    }
    return `${Math.floor(minutes / (24 * 60))} d ago`;
}

function groupBy<T>(list: T[], key: (x: T) => string) {
    const groups = new Map<string, T[]>();
    for (const x of list) groups.set(key(x), [...(groups.get(key(x)) ?? []), x]);
    return [...groups.values()];
}

export default function SoapNotesDue({ portal }: { portal: "admin" | "doctor" }) {
    const { data: session } = useSession();
    const me = session?.user;
    const searchParams = useSearchParams();
    const [date, setDate] = useState(() => {
        const asked = searchParams.get("date");
        return asked && DAY.test(asked) ? asked : ammanToday();
    });
    const [showEarlier, setShowEarlier] = useState(false);
    // null until a chip is clicked: a doctor then starts on their own
    // sessions, an admin on everyone's.
    const [filter, setFilter] = useState<string | null>(null);
    const [rows, setRows] = useState<DueRow[]>([]);
    const [earlier, setEarlier] = useState<DueRow[]>([]);
    const [doctors, setDoctors] = useState<Doctor[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [now, setNow] = useState(() => new Date());

    const isDoctor = me?.role === "DOCTOR";
    const active = filter ?? (isDoctor && me?.id ? me.id : "all");
    const today = ammanToday(now);

    // A doctor sees a day only once it opens at 09:30 (TJ-064); the server
    // sends nothing before then, which must not read as "every note written".
    const hiddenFrom = me ? sessionsHiddenFrom(me) : null;
    const dayLocked = hiddenFrom !== null && new Date(date) >= hiddenFrom;

    const load = useCallback(async () => {
        setLoading(true);
        setError("");
        try {
            const [dayRes, earlierRes] = await Promise.all([
                fetch(`/api/reservations/soap-due?from=${date}&to=${date}`),
                fetch(`/api/reservations/soap-due?from=${shiftDay(date, -7)}&to=${shiftDay(date, -1)}`),
            ]);
            if (!dayRes.ok || !earlierRes.ok) throw new Error("soap-due");
            const [day, before] = await Promise.all([dayRes.json(), earlierRes.json()]);
            setRows(Array.isArray(day.rows) ? day.rows : []);
            setEarlier(Array.isArray(before.rows) ? before.rows : []);
        } catch {
            setRows([]);
            setEarlier([]);
            setError("Could not load the SOAP notes. Try again in a moment.");
        }
        setNow(new Date());
        setLoading(false);
    }, [date]);

    useEffect(() => { load(); }, [load]);
    // Sessions move from Later to Due as they end, so look again every five
    // minutes while the page is open.
    useEffect(() => {
        const timer = setInterval(load, 5 * 60 * 1000);
        return () => clearInterval(timer);
    }, [load]);

    useEffect(() => {
        fetch("/api/employees/doctors")
            .then((res) => (res.ok ? res.json() : []))
            .then((data) => setDoctors(Array.isArray(data) ? data.filter((d: Doctor & { status: string }) => d.status === "ACTIVE") : []))
            .catch(() => {});
    }, []);

    const pickDate = (next: string) => {
        setDate(next);
        setShowEarlier(false);
    };

    const matches = (r: DueRow) => active === "all" || doctorKey(r) === active;
    const earlierDue = earlier.filter((r) => r.due);
    // What the chips count: the day's Due notes, or the earlier days' notes.
    const counted = showEarlier ? earlierDue : rows.filter((r) => r.due);
    const countFor = (id: string) => counted.filter((r) => id === "all" || doctorKey(r) === id).length;

    const chips: { id: string; label: string; color?: string | null }[] = isDoctor && me?.id
        ? [
            { id: me.id, label: "Mine", color: doctors.find((d) => d.id === me.id)?.color ?? null },
            { id: "all", label: "All doctors" },
            ...doctors.filter((d) => d.id !== me.id).map((d) => ({ id: d.id, label: d.name, color: d.color })),
        ]
        : [
            { id: "all", label: "All doctors" },
            ...doctors.map((d) => ({ id: d.id, label: d.name, color: d.color })),
        ];

    // A locked day (TJ-064) has nothing to show; the server sends nothing.
    const visible = dayLocked ? [] : rows.filter(matches);
    const due = visible.filter((r) => r.due);
    const later = visible.filter((r) => !r.due);
    const earlierVisible = earlierDue.filter(matches);
    const showDoctor = active === "all";

    // Where Write note goes. An admin writes in the popup on the patient file
    // (TJ-065); a doctor on the session page's SOAP tab, for their own
    // sessions only. A colleague's session, or one whose doctor was deleted,
    // opens read-only instead (TJ-062).
    const action = (r: DueRow) => {
        if (portal === "admin") {
            return { href: `/admin/patients/${r.patient.id}?soap=${r.id}`, label: "Write note", write: true };
        }
        const mine = me?.role === "ADMIN" || (!!r.doctor && r.doctor.id === me?.id);
        return mine
            ? { href: `/doctor/session/${r.id}?tab=soap`, label: "Write note", write: true }
            : { href: `/doctor/session/${r.id}`, label: "Open", write: false };
    };

    const table = (list: DueRow[], { doctor, ended }: { doctor: boolean; ended: boolean }) => (
        <table className="staff-table staff-soap-table">
            <thead>
                <tr>
                    <th>Time</th>
                    <th>Patient</th>
                    {doctor && <th>Doctor</th>}
                    {ended && <th>Ended</th>}
                    <th><span className="staff-soap-sr">Action</span></th>
                </tr>
            </thead>
            <tbody>
                {list.map((r) => {
                    const a = action(r);
                    const primary = portal === "doctor" && a.write && r.due;
                    return (
                        <tr key={r.id}>
                            <td className="staff-soap-time">{timeRange(r)}</td>
                            <td className="staff-soap-patient" dir="auto">{r.patient.name}</td>
                            {doctor && (
                                <td><span className="staff-doctor"><span className="staff-doctor-dot" style={{ background: doctorColor(r) }} aria-hidden="true" />{doctorName(r)}</span></td>
                            )}
                            {ended && <td className="staff-soap-ago">{endedAgo(r, now)}</td>}
                            <td className="staff-soap-action">
                                <Link href={a.href} className={`staff-btn staff-btn-sm ${primary ? "staff-btn-primary" : "staff-btn-secondary"}`}>
                                    {a.write && <PenLine size={14} aria-hidden="true" />}{a.label}
                                </Link>
                            </td>
                        </tr>
                    );
                })}
            </tbody>
        </table>
    );

    // Due notes: under each doctor's name when everyone is shown, the doctor
    // furthest behind first; in one table when a single doctor is.
    const byDoctor = (list: DueRow[], ended: boolean) =>
        showDoctor ? (
            groupBy(list, doctorKey)
                .sort((a, b) => b.length - a.length || doctorName(a[0]).localeCompare(doctorName(b[0])))
                .map((group) => (
                    <div key={doctorKey(group[0])} className="staff-table-wrap">
                        <div className="staff-soap-group-head">
                            <span className="staff-doctor-dot" style={{ background: doctorColor(group[0]) }} aria-hidden="true" />
                            {doctorName(group[0])}
                            <span className="staff-soap-count">{group.length} due</span>
                        </div>
                        {table(group, { doctor: false, ended })}
                    </div>
                ))
        ) : (
            <div className="staff-table-wrap">{table(list, { doctor: false, ended })}</div>
        );

    const isToday = date === today;
    const allWritten = (
        <div className="staff-panel">
            <StaffEmpty
                icon={CircleCheck}
                title="Every note is written"
                hint={showEarlier
                    ? "No session in the 7 days before this one is missing its SOAP note."
                    : date > today
                        ? "No session on this day has ended yet."
                        : "No session that has ended on this day is missing its SOAP note."}
            />
        </div>
    );

    let body: React.ReactNode;
    if (loading) {
        body = <StaffSkeleton kind="cards" label="Loading SOAP notes…" />;
    } else if (error) {
        body = <div className="staff-form-error" role="alert">{error}</div>;
    } else if (showEarlier) {
        body = earlierVisible.length === 0 ? allWritten : (
            groupBy(earlierVisible, (r) => r.sessionDate.slice(0, 10)).map((day) => (
                <section key={day[0].sessionDate} className="staff-soap-section">
                    <h2>
                        <span className="staff-soap-dot staff-soap-dot-due" aria-hidden="true" />
                        {formatDay(day[0].sessionDate.slice(0, 10))}
                        <span className="staff-soap-count">· {day.length}</span>
                    </h2>
                    <div className="staff-table-wrap">{table(day, { doctor: showDoctor, ended: false })}</div>
                </section>
            ))
        );
    } else if (dayLocked) {
        body = (
            <div className="staff-panel staff-soap-locked">
                {`This day's schedule opens at ${SCHEDULE_OPEN_LABEL} on ${formatDay(date)}.`}
            </div>
        );
    } else if (due.length === 0 && later.length === 0) {
        body = allWritten;
    } else {
        body = (
            <>
                {due.length > 0 && (
                    <section className="staff-soap-section">
                        <div>
                            <h2>
                                <span className="staff-soap-dot staff-soap-dot-due" aria-hidden="true" />
                                Due now <span className="staff-soap-count">· {due.length}</span>
                            </h2>
                            <p className="staff-soap-hint">The session has ended and its note is still empty.</p>
                        </div>
                        {byDoctor(due, true)}
                    </section>
                )}
                {later.length > 0 && (
                    <section className="staff-soap-section">
                        <div>
                            <h2 className="staff-soap-later">
                                <span className="staff-soap-dot" aria-hidden="true" />
                                {isToday ? "Later today" : "Not over yet"} <span className="staff-soap-count">· {later.length}</span>
                            </h2>
                            <p className="staff-soap-hint">Each moves up to Due when its session ends.</p>
                        </div>
                        <div className="staff-table-wrap">{table(later, { doctor: showDoctor, ended: false })}</div>
                    </section>
                )}
            </>
        );
    }

    return (
        <div>
            <div className="staff-day-header">
                <div className="staff-day-top">
                    <div className="staff-day-title">
                        <h1>SOAP Notes</h1>
                        <div className="staff-day-steps">
                            <button type="button" className="staff-day-step" onClick={() => pickDate(shiftDay(date, -1))}>← Yesterday</button>
                            <button type="button" className="staff-day-step staff-day-today" onClick={() => pickDate(ammanToday())}>Today</button>
                            <button type="button" className="staff-day-step" onClick={() => pickDate(shiftDay(date, 1))}>Tomorrow →</button>
                        </div>
                    </div>
                </div>
                <div className="staff-day-sub">
                    <div className="staff-day-info">
                        <DatePickerPopover selectedDate={date} onDateSelect={pickDate} doctorId={active} label={formatDay(date)} />
                        {!loading && !error && (
                            <div className="staff-day-summary">
                                {showEarlier ? (
                                    <button type="button" className="staff-day-step" onClick={() => setShowEarlier(false)}>
                                        ← Back to {formatDay(date)}
                                    </button>
                                ) : (
                                    <>
                                        {due.length > 0 && (
                                            <span className="staff-day-chip staff-day-chip-warn"><b>{due.length}</b> note{due.length === 1 ? "" : "s"} due</span>
                                        )}
                                        {later.length > 0 && (
                                            <span className="staff-day-chip"><b>{later.length}</b> {isToday ? "later today" : "not over yet"}</span>
                                        )}
                                        {earlierVisible.length > 0 && (
                                            <button type="button" className="staff-day-chip staff-day-chip-warn staff-soap-earlier" onClick={() => setShowEarlier(true)}>
                                                <b>{earlierVisible.length}</b> more from the last 7 days →
                                            </button>
                                        )}
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {showEarlier && (
                <p className="staff-soap-hint staff-soap-earlier-title">Still missing from the 7 days before {formatDay(date)}.</p>
            )}

            <div className="staff-soap-chips" role="group" aria-label="Doctor">
                {chips.map((c) => {
                    const count = countFor(c.id);
                    return (
                        <button
                            key={c.id}
                            type="button"
                            className={`staff-soap-chip ${active === c.id ? "active" : ""}`}
                            aria-pressed={active === c.id}
                            aria-label={`${c.label}, ${count} due`}
                            onClick={() => setFilter(c.id)}
                        >
                            {c.color !== undefined && <span className="staff-doctor-dot" style={{ background: c.color ?? undefined }} aria-hidden="true" />}
                            {c.label}
                            {count > 0
                                ? <span className="staff-nav-badge">{count}</span>
                                : <CircleCheck size={15} className="staff-soap-done" aria-hidden="true" />}
                        </button>
                    );
                })}
            </div>

            {body}
        </div>
    );
}
