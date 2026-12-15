"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Calendar from "@/app/components/Calendar";
import DayHeader, { todayISO } from "@/app/components/DayHeader";
import { isMissingPhone } from "@/lib/phone";
import { Plus } from "lucide-react";
import { useConfirm } from "@/app/components/ConfirmDialog";
import StaffModal from "@/app/components/StaffModal";
import StaffSkeleton from "@/app/components/StaffSkeleton";
import TimeOfDayBadge from "@/app/components/TimeOfDayBadge";

interface Doctor {
    id: string;
    name: string;
    color: string | null;
}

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
}

type ReservationDetail = Reservation & {
    nextSessionNote?: string | null;
    paymentType?: string | null;
    injuryPlace?: string | null;
    previousSessionNote?: string | null;
    previousSessionDate?: string | null;
    soapNote?: {
        subjective?: string | null;
        objective?: string | null;
        assessment?: string | null;
        plan?: string | null;
    } | null;
};

export default function AdminDashboard() {
    const confirm = useConfirm();
    const router = useRouter();
    const [selectedDate, setSelectedDate] = useState(todayISO());
    const [doctorFilter, setDoctorFilter] = useState("all");
    const [doctors, setDoctors] = useState<Doctor[]>([]);
    const [reservations, setReservations] = useState<Reservation[]>([]);
    const [loading, setLoading] = useState(true);
    const [dupCount, setDupCount] = useState(0);
    const [soapDue, setSoapDue] = useState(0);

    const [statusError, setStatusError] = useState("");

    // Reservation detail modal
    const [detailId, setDetailId] = useState<number | null>(null);
    const [detail, setDetail] = useState<ReservationDetail | null>(null);

    // Duplicate modal
    const [dupId, setDupId] = useState<number | null>(null);
    const [dupDate, setDupDate] = useState("");
    const [dupTime, setDupTime] = useState("");

    const fetchDoctors = useCallback(async () => {
        const res = await fetch("/api/employees/doctors");
        const data = await res.json();
        setDoctors(data.filter((d: Doctor & { status: string }) => d.status === "ACTIVE"));
    }, []);

    const fetchDuplicateCount = useCallback(async () => {
        const res = await fetch("/api/patients/duplicates");
        const data = await res.json();
        setDupCount(data.total || 0);
    }, []);

    const fetchReservations = useCallback(async () => {
        setLoading(true);
        const params = new URLSearchParams({ date: selectedDate });
        if (doctorFilter !== "all") params.set("doctorId", doctorFilter);
        const res = await fetch(`/api/reservations?${params}`);
        const data = await res.json();
        setReservations(Array.isArray(data) ? data : []);
        setLoading(false);
    }, [selectedDate, doctorFilter]);

    useEffect(() => { fetchDoctors(); }, [fetchDoctors]);
    useEffect(() => { fetchReservations(); }, [fetchReservations]);
    useEffect(() => { fetchDuplicateCount(); }, [fetchDuplicateCount]);

    // The day's SOAP notes still unwritten once their session is over, for
    // the chip beside the duplicates link. (TJ-080)
    useEffect(() => {
        fetch(`/api/reservations/soap-due?count=1&from=${selectedDate}`)
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => setSoapDue(typeof data?.due === "number" ? data.due : 0))
            .catch(() => {});
    }, [selectedDate]);

    const handleStatusChange = async (id: number, status: string) => {
        setStatusError("");
        const res = await fetch(`/api/reservations/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status }),
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            setStatusError(data.error || "Could not change the session status.");
            return;
        }
        fetchReservations();
    };

    const handleDelete = async (id: number) => {
        const patientName = reservations.find((r) => r.id === id)?.patient.name;
        if (!(await confirm({
            title: "Delete this reservation?",
            message: `${patientName ? `${patientName}'s session` : "The session"} is removed from the calendar for good. This can't be undone.`,
            confirmLabel: "Delete",
            tone: "danger",
        }))) return;
        await fetch(`/api/reservations/${id}`, { method: "DELETE" });
        fetchReservations();
    };

    const handleDuplicate = (id: number) => {
        setDupId(id);
        setDupDate("");
        setDupTime("");
    };

    const submitDuplicate = async () => {
        if (!dupId || !dupDate) return;
        await fetch(`/api/reservations/${dupId}/duplicate`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sessionDate: dupDate, sessionTime: dupTime || undefined }),
        });
        setDupId(null);
        fetchReservations();
    };

    // Mirrors the "+ Add Reservation" button: both go to the booking page.
    // (The old in-file booking modal was removed in TJ-068a.) Carries the
    // clicked hour so the form opens on the right time.
    const handleEmptyClick = (hour: number) => {
        const time = `${String(hour).padStart(2, "0")}:00`;
        window.location.href = `/admin/reservations/new?date=${selectedDate}&time=${time}`;
    };

    const handleEdit = (id: number) => {
        window.location.href = `/admin/reservations/${id}/edit`;
    };

    // The card body goes to the person, not the appointment — the file is where
    // the phone numbers, history and documents are. The appointment's own detail
    // view moved into the card menu as "Session Details". (TJ-048)
    const handleSlotClick = (id: number) => {
        const r = reservations.find((x) => x.id === id);
        if (!r) return;
        router.push(`/admin/patients/${r.patient.id}`);
    };

    const handleViewDetails = async (id: number) => {
        const res = await fetch(`/api/reservations/${id}`);
        const data = await res.json();
        setDetail(data);
        setDetailId(id);
    };

    return (
        <div className="dashboard">
            {statusError && (
                <div className="error-msg status-error" role="alert">
                    <span>{statusError}</span>
                    <button className="dismiss-error" onClick={() => setStatusError("")}>Dismiss</button>
                </div>
            )}
            <DayHeader
                title="Dashboard"
                date={selectedDate}
                onDateChange={setSelectedDate}
                doctorFilter={doctorFilter}
                onDoctorFilterChange={setDoctorFilter}
                doctorOptions={doctors.map((d) => ({ value: d.id, label: d.name }))}
                action={<button className="staff-btn staff-btn-primary" onClick={() => { window.location.href = `/admin/reservations/new?date=${selectedDate}`; }}><Plus size={15} aria-hidden="true" />Add Reservation</button>}
                statuses={reservations.map((r) => r.status)}
                extra={<>
                    {soapDue > 0 && (
                        <Link href={`/admin/soap-notes?date=${selectedDate}`} className="staff-day-chip staff-day-chip-warn">
                            <b>{soapDue}</b> SOAP note{soapDue === 1 ? "" : "s"} due →
                        </Link>
                    )}
                    {dupCount > 0 && (
                        <Link href="/admin/patients/duplicates" className="staff-day-chip staff-day-chip-warn">
                            <b>{dupCount}</b> Possible duplicate{dupCount === 1 ? "" : "s"} →
                        </Link>
                    )}
                </>}
                doctors={doctors}
            />

            {/* Main layout */}
            <div className="main-layout">
                <div className="calendar-col">
                    {loading ? (
                        <StaffSkeleton kind="calendar" label="Loading the schedule…" />
                    ) : (
                        <Calendar
                            reservations={reservations}
                            onStatusChange={handleStatusChange}
                            onDuplicate={handleDuplicate}
                            onDelete={handleDelete}
                            onSlotClick={handleSlotClick}
                            onEdit={handleEdit}
                            onViewDetails={handleViewDetails}
                            onEmptyClick={handleEmptyClick}
                            canDelete
                        />
                    )}
                </div>
            </div>

            {/* Duplicate Modal (design 2B, TJ-069d1) */}
            {dupId !== null && (
                <StaffModal
                    title="Duplicate Reservation"
                    onClose={() => setDupId(null)}
                    footer={<>
                        <button className="staff-btn staff-btn-secondary" onClick={() => setDupId(null)}>Cancel</button>
                        <button className="staff-btn staff-btn-primary" onClick={submitDuplicate} disabled={!dupDate}>Duplicate</button>
                    </>}
                >
                    <div className="staff-field-row">
                        <div className="staff-field">
                            <label htmlFor="dup-date">New date</label>
                            <input id="dup-date" type="date" value={dupDate} onChange={(e) => setDupDate(e.target.value)} autoFocus />
                        </div>
                        <div className="staff-field">
                            <label htmlFor="dup-time">New time</label>
                            <input id="dup-time" type="time" value={dupTime} onChange={(e) => setDupTime(e.target.value)} />
                            <TimeOfDayBadge time={dupTime} />
                            <span className="staff-field-hint">Leave empty to keep the same time</span>
                        </div>
                    </div>
                </StaffModal>
            )}

            {/* Reservation Detail Modal (design 2B, TJ-069d1) */}
            {detailId !== null && detail && (
                <StaffModal
                    title={detail.patient.name}
                    wide
                    onClose={() => { setDetailId(null); setDetail(null); }}
                    footer={<>
                        <button className="staff-btn staff-btn-secondary" onClick={() => { setDetailId(null); setDetail(null); }}>Close</button>
                        <button className="staff-btn staff-btn-primary" onClick={() => router.push(`/admin/patients/${detail.patient.id}?soap=${detail.id}`)}>Edit SOAP Note</button>
                    </>}
                >
                    <div className="detail-grid">
                        <div className="detail-item"><span className="detail-label">Phone</span><span>{isMissingPhone(detail.patient.phone1) ? <span className="no-phone">No phone</span> : detail.patient.phone1}</span></div>
                        <div className="detail-item"><span className="detail-label">Doctor</span><span>{detail.doctor?.name ?? detail.doctorNameSnapshot ?? "—"}</span></div>
                        <div className="detail-item"><span className="detail-label">Status</span><span>{detail.status.replace("_", " ")}</span></div>
                        <div className="detail-item"><span className="detail-label">Payment</span><span>{detail.paymentType || "—"}</span></div>
                        {detail.note && <div className="detail-item full"><span className="detail-label">Note</span><span>{detail.note}</span></div>}
                        {detail.nextSessionNote && <div className="detail-item full"><span className="detail-label">Next Session Note</span><span>{detail.nextSessionNote}</span></div>}
                        {detail.previousSessionNote && (
                            <div className="detail-item full prev-note">
                                <span className="detail-label">From Previous Session {detail.previousSessionDate ? `(${new Date(detail.previousSessionDate).toLocaleDateString()})` : ""}</span>
                                <span>{detail.previousSessionNote}</span>
                            </div>
                        )}
                    </div>
                    {/* Drawn whether or not the note has text, with a way into
                        its editor on the patient file. (TJ-065) */}
                    <div className="soap-section">
                        <h3>SOAP Note</h3>
                        {detail.soapNote && (detail.soapNote.subjective || detail.soapNote.objective || detail.soapNote.assessment || detail.soapNote.plan) ? (
                            <>
                                {detail.soapNote.subjective && <div className="soap-field"><strong>S:</strong> {detail.soapNote.subjective}</div>}
                                {detail.soapNote.objective && <div className="soap-field"><strong>O:</strong> {detail.soapNote.objective}</div>}
                                {detail.soapNote.assessment && <div className="soap-field"><strong>A:</strong> {detail.soapNote.assessment}</div>}
                                {detail.soapNote.plan && <div className="soap-field"><strong>P:</strong> {detail.soapNote.plan}</div>}
                            </>
                        ) : (
                            <div className="soap-field">No SOAP note yet.</div>
                        )}
                    </div>
                </StaffModal>
            )}

            <style jsx>{`
                .main-layout { display: block; }
                .calendar-col { min-width: 0; }
                .error-msg {
                    background: rgba(220,38,38,0.1); border: 1px solid rgba(220,38,38,0.2);
                    color: #fca5a5; padding: 0.5rem 0.75rem; border-radius: var(--radius-sm, 2px);
                    font-size: var(--staff-size-base); margin-bottom: 0.75rem;
                }
                .status-error {
                    display: flex; align-items: center; justify-content: space-between;
                    gap: 0.75rem; margin-bottom: 1rem;
                }
                .dismiss-error {
                    background: none; border: none; color: #fca5a5; text-decoration: underline;
                    font-size: var(--staff-size-sm); cursor: pointer; font-family: inherit; flex-shrink: 0;
                }
                .dismiss-error:hover { color: #fff; }
                .detail-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem 1rem; margin-top: 0.75rem; }
                .detail-item { display: flex; flex-direction: column; gap: 0.15rem; }
                .detail-item.full { grid-column: 1 / -1; }
                .detail-label { font-size: var(--staff-size-xs); color: rgba(255,255,255,0.4); font-weight: 500; text-transform: uppercase; letter-spacing: 0.03em; }
                .detail-item span:not(.detail-label) { font-size: var(--staff-size-base); color: rgba(255,255,255,0.85); }
                .prev-note { background: rgba(255,255,255,0.03); padding: 0.5rem 0.65rem; border-radius: var(--radius-sm, 2px); border-left: 2px solid rgba(255,255,255,0.1); }
                .soap-section { margin-top: 1rem; padding-top: 0.75rem; border-top: 1px solid rgba(255,255,255,0.06); }
                .soap-section h3 { font-size: var(--staff-size-base); font-weight: 600; margin-bottom: 0.5rem; }
                .soap-field { font-size: var(--staff-size-base); color: rgba(255,255,255,0.7); margin-bottom: 0.3rem; white-space: pre-wrap; }

                @media (max-width: 768px) {
                    .calendar-col { width: 100%; }
                }

                @media (max-width: 640px) {
                    .detail-grid { grid-template-columns: 1fr; }
                }
            `}</style>
        </div>
    );
}
