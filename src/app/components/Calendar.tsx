"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import ReservationSlot from "./ReservationSlot";

interface Reservation {
    id: number;
    sessionTime: string;
    status: string;
    note: string | null;
    showNoteOnCalendar: boolean;
    isTwoHours: boolean;
    patient: { id: number; name: string; phone1: string; phone2: string | null };
    doctor: { id: string; name: string; color: string | null } | null;
    doctorNameSnapshot: string | null;
    doctorColorSnapshot: string | null;
    // Sent to admin and doctors only: the session is over and its SOAP note
    // is still unwritten. (TJ-080)
    noteDue?: boolean;
}

interface CalendarProps {
    reservations: Reservation[];
    onStatusChange: (id: number, status: string) => void;
    // Optional: passed by admin and secretary only; doctors do not duplicate (TJ-061).
    onDuplicate?: (id: number) => void;
    onDelete: (id: number) => void;
    onSlotClick: (id: number) => void;
    // Fires when empty grid space is clicked, carrying the hour clicked (0-23).
    // Separate from onSlotClick, which carries a reservation id.
    onEmptyClick?: (hour: number) => void;
    // Optional: dashboards that keep a session-detail view pass it here (TJ-048).
    onViewDetails?: (id: number) => void;
    // Optional: passed only by dashboards that have an edit screen (TJ-047b/c).
    onEdit?: (id: number) => void;
    canDelete?: boolean;
    // When set (the doctor dashboard), only reservations booked under this
    // doctor offer actions; every other card is read-only. (TJ-062)
    ownerId?: string;
}

// Layout constants for the hour-row packing engine.
const DEFAULT_MIN_HOUR = 9;
const DEFAULT_MAX_HOUR = 18; // 9 AM – 6 PM reads by default, but nothing outside it is ever dropped
// px, fixed height of one hour row. Card height is derived from this
// (height = duration/60 * ROW_HEIGHT - CARD_GAP), so it cannot be lowered
// freely. Measured floors: .slot's own min-height of 48px puts a hard floor
// at 52, and a card showing a note measures 62px, needing at least 66. 68
// clears the note case with a little tolerance for a longer note or a larger
// default font. Do not reduce further without re-measuring. (TJ-044)
const ROW_HEIGHT = 68;
const CARD_GAP = 4; // keeps back-to-back reservations visually distinct without changing their time geometry
// Floor for a packed column. Lowered from 150 by TJ-049a: 150 was the width at
// which a card can still show name, phone and time at full size, not a layout
// requirement. ReservationSlot now sheds the note, then the phone, then some
// type size as its own container narrows, so 110 still identifies the session.
// Below 110 the patient's name itself starts to ellipsize — scroll instead.
const MIN_COL_WIDTH = 110;
const MAX_COL_WIDTH = 320; // never let a lone card stretch absurdly wide
const COL_GAP = 6;
const LABEL_WIDTH = 72;
// Smallest the whole grid may be scaled to before the pane scrolls instead.
// Below about 0.72 the hour labels and the card type stop being readable at a
// glance, which defeats the purpose of fitting the day on one screen. (TJ-049b)
const MIN_SCALE = 0.72;
// Narrowest pane that may be scaled at all. Below a 768px viewport the calendar
// stacks (see the @media block) and scaling would only shrink the hour column,
// so the factor is pinned to 1 there.
//
// The test is on the MEASURED PANE, not the viewport, and that is deliberate:
// the pane is always narrower than the window, so a stacked calendar is always
// pinned, and the only cost is that a desktop-layout window of roughly
// 769-833px scrolls instead of scaling. Do not "fix" this to window.innerWidth
// without re-checking that the stacked layout still gets exactly 1. (TJ-049b)
const MIN_SCALABLE_PANE_WIDTH = 769;

function formatHour(h: number) {
    if (h === 0) return "12 AM";
    if (h < 12) return `${h} AM`;
    if (h === 12) return "12 PM";
    return `${h - 12} PM`;
}

// NOTE: this reads sessionTime in the browser's local timezone while the
// server runs TZ=Asia/Amman. Pre-existing mismatch — out of scope here.
function getHour(timeStr: string) {
    return new Date(timeStr).getHours();
}

function getMinute(timeStr: string) {
    return new Date(timeStr).getMinutes();
}

function getStartMinute(r: Reservation) {
    return getHour(r.sessionTime) * 60 + getMinute(r.sessionTime);
}

function getDurationMinutes(r: Reservation) {
    return r.isTwoHours ? 120 : 60;
}

function getEndMinute(r: Reservation) {
    return getStartMinute(r) + getDurationMinutes(r);
}

// min(9, earliest reservation hour) .. max(18, latest occupied hour). The
// final row is based on the reservation's real end time: a 19:15 one-hour
// session needs both the 19:00 and 20:00 rows, while an 18:00 session ending
// exactly at 19:00 fits in the 18:00 row.
function computeHourRange(reservations: Reservation[]) {
    let minHour = DEFAULT_MIN_HOUR;
    let maxHour = DEFAULT_MAX_HOUR;
    for (const r of reservations) {
        const startHour = Math.floor(getStartMinute(r) / 60);
        const lastOccupiedHour = Math.ceil(getEndMinute(r) / 60) - 1;
        if (startHour < minHour) minHour = startHour;
        if (lastOccupiedHour > maxHour) maxHour = lastOccupiedHour;
    }
    return { minHour, maxHour };
}

// Assigns each reservation a stable column index so any two reservations
// whose real time intervals overlap never land in the same column. Endpoints
// are half-open, so a session ending at 11:30 can safely share a column with
// one beginning at 11:30.
function assignColumns(reservations: Reservation[]): Map<number, number> {
    const sorted = [...reservations].sort((a, b) => {
        const startDiff = getStartMinute(a) - getStartMinute(b);
        if (startDiff !== 0) return startDiff;
        return a.id - b.id;
    });
    const colEnd: number[] = []; // exclusive end minute of the last reservation in each column
    const colOf = new Map<number, number>();
    for (const r of sorted) {
        const start = getStartMinute(r);
        const end = getEndMinute(r);
        let placed = -1;
        for (let i = 0; i < colEnd.length; i++) {
            if (colEnd[i] <= start) {
                colEnd[i] = end;
                placed = i;
                break;
            }
        }
        if (placed === -1) {
            placed = colEnd.length;
            colEnd.push(end);
        }
        colOf.set(r.id, placed);
    }
    return colOf;
}

// width/left for column i of n. Widths are percentages of the row (so a
// quiet hour's cards fill the row proportionally) capped at MAX_COL_WIDTH
// (so a single card never stretches absurdly wide just because some other
// hour is busy and widened the shared scroll pane).
function colWidthCss(n: number, maxColWidth: number, colGap: number): string {
    if (n <= 1) return `min(100%, ${maxColWidth}px)`;
    const gapsPx = (n - 1) * colGap;
    return `min(calc((100% - ${gapsPx}px) / ${n}), ${maxColWidth}px)`;
}

function colLeftCss(n: number, i: number, maxColWidth: number, colGap: number): string {
    if (i === 0) return "0px";
    return `calc(${i} * (${colWidthCss(n, maxColWidth, colGap)} + ${colGap}px))`;
}

export default function Calendar({
    reservations,
    onStatusChange,
    onDuplicate,
    onDelete,
    onSlotClick,
    onEmptyClick,
    onViewDetails,
    onEdit,
    canDelete = false,
    ownerId,
}: CalendarProps) {
    // Measure the pane so a day that will not fit at MIN_COL_WIDTH can be drawn
    // smaller rather than pushed off the right edge. Layout constants are
    // scaled; nothing is transformed, so getBoundingClientRect and the sticky
    // hour labels keep telling the truth. (TJ-049b)
    const outerRef = useRef<HTMLDivElement>(null);
    const [paneWidth, setPaneWidth] = useState(0);
    useEffect(() => {
        const el = outerRef.current;
        if (!el) return;
        const ro = new ResizeObserver((entries) => {
            for (const entry of entries) setPaneWidth(entry.contentRect.width);
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    const { minHour, maxHour } = computeHourRange(reservations);
    const HOURS: number[] = [];
    for (let h = minHour; h <= maxHour; h++) HOURS.push(h);

    // Reservations starting in each hour, sorted by minute then id for
    // stable packing.
    const ownAt: Record<number, Reservation[]> = {};
    for (const r of reservations) {
        const h = getHour(r.sessionTime);
        (ownAt[h] ??= []).push(r);
    }
    for (const key of Object.keys(ownAt)) {
        ownAt[Number(key)].sort((a, b) => {
            const ma = getMinute(a.sessionTime);
            const mb = getMinute(b.sessionTime);
            if (ma !== mb) return ma - mb;
            return a.id - b.id;
        });
    }

    const colOf = assignColumns(reservations);

    function activeAt(h: number): Reservation[] {
        const rowStart = h * 60;
        const rowEnd = rowStart + 60;
        return reservations.filter((r) => getStartMinute(r) < rowEnd && getEndMinute(r) > rowStart);
    }

    function crossesBoundaryAfter(h: number): boolean {
        const boundary = (h + 1) * 60;
        return reservations.some((r) => getStartMinute(r) < boundary && getEndMinute(r) > boundary);
    }

    // Column count each row needs before cross-row equalization.
    const nNeeded: Record<number, number> = {};
    for (const h of HOURS) {
        const active = activeAt(h);
        nNeeded[h] = active.length === 0
            ? 0
            : Math.max(...active.map((r) => colOf.get(r.id) ?? 0)) + 1;
    }

    // Any card crossing an hour boundary is drawn once and visually continues
    // into the next row. Because columns use percentages, every row linked by
    // those crossings must share one divisor; otherwise the carried card can
    // widen into a neighbour. Resolve each maximal chain of linked rows as a
    // single component and give the whole component its maximum needed count.
    const nFinal: Record<number, number> = { ...nNeeded };
    for (let i = 0; i < HOURS.length; i++) {
        let j = i;
        while (j < HOURS.length - 1 && crossesBoundaryAfter(HOURS[j])) {
            j++;
        }
        if (j > i) {
            let runMax = 0;
            for (let k = i; k <= j; k++) runMax = Math.max(runMax, nNeeded[HOURS[k]] || 0);
            for (let k = i; k <= j; k++) nFinal[HOURS[k]] = runMax;
        }
        i = j; // skip past the run we just resolved (loop's i++ advances one more)
    }

    const maxCols = HOURS.reduce((m, h) => Math.max(m, nFinal[h] || 0), 0);
    const paneMinWidth = maxCols > 0
        ? maxCols * MIN_COL_WIDTH + Math.max(0, maxCols - 1) * COL_GAP + LABEL_WIDTH
        : 0;
    const scale =
        paneWidth >= MIN_SCALABLE_PANE_WIDTH && paneMinWidth > paneWidth
            ? Math.max(MIN_SCALE, paneWidth / paneMinWidth)
            : 1;
    const rowHeight = Math.round(ROW_HEIGHT * scale);
    const labelWidth = Math.round(LABEL_WIDTH * scale);
    const scaledColGap = Math.round(COL_GAP * scale);
    const scaledMaxColWidth = Math.round(MAX_COL_WIDTH * scale);
    const scaledPaneMinWidth = Math.round(paneMinWidth * scale);

    return (
        <div className="calendar">
            <div className="scroll-outer" ref={outerRef}>
                <div
                    className="scroll-inner"
                    style={{
                        "--pane-min-width": `${scaledPaneMinWidth}px`,
                        "--row-height": `${rowHeight}px`,
                        "--label-width": `${labelWidth}px`,
                    } as CSSProperties}
                >
                    {HOURS.map((hour) => {
                        const own = ownAt[hour] || [];
                        const n = nFinal[hour] || 0;
                        const isEmpty = activeAt(hour).length === 0;
                        return (
                            <div key={hour} className="time-row">
                                <div className="time-label">{formatHour(hour)}</div>
                                <div
                                    className="time-slots"
                                    onClick={(e) => {
                                        if (!onEmptyClick) return;
                                        // Only empty space: a click that landed on or inside a
                                        // card belongs to that card's own handler.
                                        if ((e.target as HTMLElement).closest(".card-wrap")) return;
                                        onEmptyClick(hour);
                                    }}
                                    style={onEmptyClick ? { cursor: "copy" } : undefined}
                                >
                                    {isEmpty && <div className="empty-slot" />}
                                    {own.map((r) => {
                                        const idx = colOf.get(r.id) ?? 0;
                                        const minute = getMinute(r.sessionTime);
                                        const top = (minute / 60) * rowHeight;
                                        const height = (getDurationMinutes(r) / 60) * rowHeight - CARD_GAP;
                                        return (
                                            <div
                                                key={r.id}
                                                className="card-wrap"
                                                style={{
                                                    top,
                                                    left: colLeftCss(n, idx, scaledMaxColWidth, scaledColGap),
                                                    width: colWidthCss(n, scaledMaxColWidth, scaledColGap),
                                                    height,
                                                    zIndex: r.isTwoHours ? 2 : 1,
                                                }}
                                            >
                                                <ReservationSlot
                                                    id={r.id}
                                                    patientName={r.patient.name}
                                                    patientPhone={r.patient.phone1}
                                                    doctorName={r.doctor?.name ?? r.doctorNameSnapshot ?? "Deleted doctor"}
                                                    doctorColor={r.doctor?.color ?? r.doctorColorSnapshot ?? "#666"}
                                                    status={r.status}
                                                    time={new Date(r.sessionTime).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
                                                    note={r.note}
                                                    showNoteOnCalendar={r.showNoteOnCalendar}
                                                    isTwoHours={r.isTwoHours}
                                                    noteDue={r.noteDue}
                                                    onStatusChange={onStatusChange}
                                                    onDuplicate={onDuplicate}
                                                    onDelete={onDelete}
                                                    onClick={onSlotClick}
                                                    onViewDetails={onViewDetails}
                                                    onEdit={onEdit}
                                                    canDelete={canDelete}
                                                    readOnly={ownerId !== undefined && r.doctor?.id !== ownerId}
                                                />
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            <style jsx>{`
                .calendar {
                    background: rgba(255,255,255,0.02); border: 1px solid rgba(255,255,255,0.12);
                    border-radius: var(--radius-md, 4px); overflow: hidden;
                }
                .scroll-outer {
                    overflow-x: auto;
                }
                .scroll-inner {
                    width: max(100%, var(--pane-min-width, 100%));
                }
                .time-row {
                    display: flex; border-bottom: 1px solid rgba(255,255,255,0.14);
                    height: var(--row-height, ${ROW_HEIGHT}px);
                }
                .time-row:nth-child(even) { background: rgba(255,255,255,0.02); }
                .time-row:last-child { border-bottom: none; }
                .time-label {
                    width: var(--label-width, ${LABEL_WIDTH}px); flex-shrink: 0; padding: 0.5rem 0.6rem;
                    font-size: 0.72rem; color: rgba(255,255,255,0.4);
                    font-weight: 500; text-align: right; border-right: 1px solid rgba(255,255,255,0.14);
                    font-variant-numeric: tabular-nums;
                    position: sticky; left: 0; z-index: 3;
                    background: var(--bg-dark, #1a2e35);
                }
                .time-slots {
                    flex: 1; min-width: 0; position: relative;
                }
                .card-wrap {
                    position: absolute;
                    /* The query container is the COLUMN, not the card: an element
                       cannot be styled by a container query it establishes itself,
                       so .slot could never respond to one it owned. Named, so the
                       @container rules over in ReservationSlot.tsx bind to this box
                       explicitly across the two style blocks. (TJ-049a) */
                    container: reservation-card / inline-size;
                }
                .empty-slot {
                    position: absolute; inset: 0;
                    background: rgba(255,255,255,0.03);
                    border: 1px solid rgba(255,255,255,0.08);
                    border-radius: var(--radius-sm, 2px);
                }

                @media (max-width: 768px) {
                    .scroll-outer { overflow-x: visible; }
                    .scroll-inner { width: 100% !important; }
                    .time-row { height: auto; }
                    .time-label { position: static; background: none; padding-top: 0.6rem; }
                    .time-slots {
                        position: static; display: flex; flex-direction: column; gap: 3px;
                        padding: 3px 6px 3px 0;
                    }
                    .card-wrap {
                        position: static !important; top: auto !important; left: auto !important;
                        width: 100% !important; height: auto !important; z-index: auto !important;
                    }
                    .empty-slot { position: static; min-height: 54px; }
                }
            `}</style>
        </div>
    );
}
