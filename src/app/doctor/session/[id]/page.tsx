"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { use } from "react";
import { useUnsavedChanges } from "@/lib/useUnsavedChanges";
import { History, Phone } from "lucide-react";
import StaffEmpty from "@/app/components/StaffEmpty";
import StaffSkeleton from "@/app/components/StaffSkeleton";
import { STATUS_COLORS, STATUS_LABELS } from "@/lib/reservationStatus";
import ClinicalAssessment from "@/app/components/ClinicalAssessment";
import { isMissingPhone } from "@/lib/phone";

interface ReservationDetail {
    id: number;
    sessionDate: string;
    sessionTime: string;
    status: string;
    note: string | null;
    nextSessionNote: string | null;
    paymentType: string | null;
    injuryPlace: string | null;
    isTwoHours: boolean;
    previousSessionNote: string | null;
    previousSessionDate: string | null;
    // phone1/phone2 are sent to an admin viewing this page, never to a doctor. (TJ-054)
    patient: { id: number; name: string; phone1?: string; phone2?: string | null; archived: boolean };
    doctor: { id: string; name: string; color: string | null } | null;
    doctorNameSnapshot: string | null;
    soapNote: { subjective: string | null; objective: string | null; assessment: string | null; plan: string | null } | null;
}

interface PastSession {
    id: number;
    sessionDate: string;
    sessionTime: string;
    status: string;
    injuryPlace: string | null;
    paymentType: string | null;
    doctor: { name: string; color: string | null } | null;
    doctorNameSnapshot: string | null;
    doctorColorSnapshot: string | null;
}

export default function DoctorSessionPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = use(params);
    const router = useRouter();
    const { data: authSession } = useSession();
    const [reservation, setReservation] = useState<ReservationDetail | null>(null);
    const [pastSessions, setPastSessions] = useState<PastSession[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    // A doctor may change only a session booked under them; a colleague's
    // opens read-only. An admin may open this page too and keeps every
    // action. Until the signed-in user is known, nothing is offered. (TJ-062)
    const me = authSession?.user;
    const isColleagues = !!me && me.role === "DOCTOR" && reservation?.doctor?.id !== me.id;
    const readOnly = !me || isColleagues;
    const ownerName = reservation?.doctor?.name ?? reservation?.doctorNameSnapshot ?? "another doctor";

    // Editable fields — session date, time, and doctor are not editable by a
    // doctor (only admin/secretary reschedule or reassign); Injury Place is.
    const [editInjury, setEditInjury] = useState("");

    // SOAP form
    const [soapForm, setSoapForm] = useState({ subjective: "", objective: "", assessment: "", plan: "" });
    const [savingSoap, setSavingSoap] = useState(false);
    const [soapSaved, setSoapSaved] = useState(false);
    const [soapError, setSoapError] = useState("");

    // Whether the Clinical Assessment has unsaved edits; <ClinicalAssessment>
    // reports it. (TJ-067b)
    const [intakeDirty, setIntakeDirty] = useState(false);

    // Tabs. Opens on the SOAP tab when sent from the SOAP Notes page. (TJ-080)
    const searchParams = useSearchParams();
    const [activeTab, setActiveTab] = useState<"details" | "history" | "soap" | "intake">(
        searchParams.get("tab") === "soap" ? "soap" : "details"
    );

    // Both clinical forms are guarded together: fetchData() repopulates the
    // SOAP form and, by showing "Loading session…", unmounts the Clinical
    // Assessment, so either being dirty is enough to lose work.
    // Starts as the empty form, so a page that never loads a session (for
    // "Session not found") holds nothing unsaved. (TJ-075)
    const [soapBaseline, setSoapBaseline] = useState<string>(JSON.stringify({ subjective: "", objective: "", assessment: "", plan: "" }));
    const clinicalDirty = JSON.stringify(soapForm) !== soapBaseline || intakeDirty;
    const { confirmDiscard } = useUnsavedChanges(clinicalDirty, { title: "Leave without saving?", message: "Your unsaved SOAP or Clinical Intake text will be lost." });

    const fetchData = useCallback(async () => {
        setLoading(true);
        const [resRes, soapData] = await Promise.all([
            fetch(`/api/reservations/${id}`),
            fetch(`/api/reservations/${id}/soap`).then((r) => r.json()),
        ]);
        // A missing session, or one on a day that has not opened yet, comes
        // back 404. Show "Session not found" rather than drawing the error
        // body as if it were a session. (TJ-064)
        if (!resRes.ok) {
            setReservation(null);
            setLoading(false);
            return;
        }
        const resData = await resRes.json();

        setReservation(resData);
        setEditInjury(resData.injuryPlace || "");
        setSoapForm({
            subjective: soapData?.subjective || "",
            objective: soapData?.objective || "",
            assessment: soapData?.assessment || "",
            plan: soapData?.plan || "",
        });
        setSoapBaseline(JSON.stringify({
            subjective: soapData?.subjective || "",
            objective: soapData?.objective || "",
            assessment: soapData?.assessment || "",
            plan: soapData?.plan || "",
        }));

        // Fetch all past sessions for this patient. The Clinical Assessment
        // loads its own pages. (TJ-067b)
        if (resData.patient?.id) {
            const sessRes = await fetch(`/api/reservations?patientId=${resData.patient.id}`);
            const sessData = await sessRes.json();
            setPastSessions(
                (Array.isArray(sessData) ? sessData : [])
                    .filter((s: PastSession) => s.id !== resData.id)
                    .sort((a: PastSession, b: PastSession) => new Date(b.sessionDate).getTime() - new Date(a.sessionDate).getTime())
            );
        }
        setLoading(false);
    }, [id]);

    useEffect(() => { fetchData(); }, [fetchData]);

    const handleSaveDetails = async () => {
        if (!(await confirmDiscard({ title: "Save the session details?", message: "Saving reloads this page, so your unsaved SOAP or Clinical Intake text will be lost.", confirmLabel: "Save anyway" }))) return;
        setSaving(true);
        await fetch(`/api/reservations/${id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ injuryPlace: editInjury }),
        });
        setSaving(false);
        fetchData();
    };

    const handleSaveSoap = async () => {
        setSavingSoap(true);
        const res = await fetch(`/api/reservations/${id}/soap`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(soapForm),
        }).catch(() => null);
        setSavingSoap(false);
        // Only a save that actually landed may clear the guard or say "Saved".
        // A failed one says so, and the text stays unsaved with the warning
        // still armed. (TJ-024's SOAP half, folded into TJ-080: until then a
        // failed save showed "✓ Saved".)
        if (!res?.ok) {
            const data = res ? await res.json().catch(() => ({})) : {};
            setSoapError(data.error || "Could not save the SOAP note. Your text is still here: try again.");
            return;
        }
        setSoapError("");
        setSoapBaseline(JSON.stringify(soapForm));
        setSoapSaved(true);
        setTimeout(() => setSoapSaved(false), 2000);
    };

    const handleStatusChange = async (status: string) => {
        if (!(await confirmDiscard({ title: "Change the session status?", message: "This reloads the page, so your unsaved SOAP or Clinical Intake text will be lost.", confirmLabel: "Change anyway" }))) return;
        await fetch(`/api/reservations/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status }),
        });
        fetchData();
    };

    const formatDate = (d: string) => new Date(d).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
    const formatTime = (t: string) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });

    if (loading) return <StaffSkeleton kind="record" label="Loading session…" back={<button className="staff-back" onClick={() => router.push("/doctor")}>← Back to Schedule</button>} />;
    if (!reservation) return <div style={{ color: "rgba(255,255,255,0.4)", padding: "3rem", textAlign: "center" }}>Session not found</div>;

    return (
        <div>
            {/* Back + Header */}
            <button
                className="staff-back"
                onClick={async () => {
                    if (await confirmDiscard({ title: "Leave without saving?", message: "Your unsaved SOAP or Clinical Intake text will be lost." })) {
                        router.push("/doctor");
                    }
                }}
            >← Back to Schedule</button>

            <div className="header">
                <div className="header-left">
                    <h1>
                        {reservation.patient.name}
                        {reservation.patient.archived && <span className="staff-badge-archived">ARCHIVED</span>}
                    </h1>
                    {typeof reservation.patient.phone1 === "string" && (
                        <div className="header-meta">
                            <span className="staff-inline-icon"><Phone size={13} aria-hidden="true" />{isMissingPhone(reservation.patient.phone1) ? <span className="no-phone">No phone</span> : reservation.patient.phone1}</span>
                            {!isMissingPhone(reservation.patient.phone2) && <span>· {reservation.patient.phone2}</span>}
                        </div>
                    )}
                </div>
                <div className="header-right">
                    <span className="status-badge" style={{ background: `${STATUS_COLORS[reservation.status]}22`, color: STATUS_COLORS[reservation.status], border: `1px solid ${STATUS_COLORS[reservation.status]}44` }}>
                        {STATUS_LABELS[reservation.status] ?? reservation.status}
                    </span>
                    {!readOnly && reservation.status !== "CHECKED_OUT" && (
                        <div className="status-actions">
                            {reservation.status === "SCHEDULED" && <button className="staff-btn staff-btn-primary staff-btn-sm" onClick={() => handleStatusChange("CHECKED_IN")}>Check In</button>}
                            {reservation.status === "CHECKED_IN" && <button className="staff-btn staff-btn-primary staff-btn-sm" onClick={() => handleStatusChange("WITH_DOCTOR")}>Start Session</button>}
                            {reservation.status === "WITH_DOCTOR" && <button className="staff-btn staff-btn-primary staff-btn-sm" onClick={() => handleStatusChange("CHECKED_OUT")}>Checkout</button>}
                            {["SCHEDULED", "CHECKED_IN"].includes(reservation.status) && <button className="staff-btn staff-btn-secondary staff-btn-sm" onClick={() => handleStatusChange("WAITING")}>Waiting</button>}
                            {reservation.status === "WAITING" && <button className="staff-btn staff-btn-primary staff-btn-sm" onClick={() => handleStatusChange("CHECKED_IN")}>Check In</button>}
                        </div>
                    )}
                </div>
            </div>

            {/* A colleague's session: readable, not changeable. Reuses the
                previous-note banner's style. (TJ-062) */}
            {isColleagues && (
                <div className="prev-note-banner">
                    <span className="prev-label">Read only</span>
                    <span>This session belongs to {ownerName}. Only they, an admin or the front desk can change it.</span>
                </div>
            )}

            {/* Previous session note */}
            {reservation.previousSessionNote && (
                <div className="prev-note-banner">
                    <span className="prev-label">Previous Session Note</span>
                    <span>{reservation.previousSessionNote}</span>
                </div>
            )}

            {/* Tabs */}
            <div className="staff-tabs">
                {(["details", "soap", "intake", "history"] as const).map((tab) => (
                    <button key={tab} className={`staff-tab ${activeTab === tab ? "active" : ""}`} onClick={() => setActiveTab(tab)}>
                        {tab === "details" ? "Session Details" : tab === "soap" ? "SOAP Note" : tab === "intake" ? "Clinical Assessment" : `History (${pastSessions.length})`}
                    </button>
                ))}
            </div>

            {/* Details Tab */}
            {activeTab === "details" && (
                <div className="staff-record-panel">
                    <div className="form-grid">
                        <div className="staff-field">
                            <label>Session Date</label>
                            <p className="readonly-value">{formatDate(reservation.sessionDate)}</p>
                        </div>
                        <div className="staff-field">
                            <label>Session Time</label>
                            <p className="readonly-value">{formatTime(reservation.sessionTime)}</p>
                        </div>
                        <div className="staff-field">
                            <label>Doctor</label>
                            <p className="readonly-value">{reservation.doctor?.name ?? reservation.doctorNameSnapshot ?? "—"}</p>
                        </div>
                        <div className="staff-field">
                            <label htmlFor="session-injury">Injury Place</label>
                            <input id="session-injury" value={editInjury} onChange={(e) => setEditInjury(e.target.value)} placeholder="e.g. Lower back, Knee…" readOnly={readOnly} />
                        </div>
                    </div>
                    <p className="field-hint">Date, time, and doctor are set by front-desk staff — contact them to reschedule or reassign this session.</p>
                    {!readOnly && (
                        <div className="card-actions">
                            <button className="staff-btn staff-btn-primary" aria-busy={saving} onClick={handleSaveDetails} disabled={saving}>{saving ? "Saving…" : "Update Session"}</button>
                        </div>
                    )}
                </div>
            )}

            {/* SOAP Tab */}
            {activeTab === "soap" && (
                <div className="staff-record-panel">
                    {soapError && <div className="staff-form-error" role="alert">{soapError}</div>}
                    <div className="soap-grid">
                        {(["subjective", "objective", "assessment", "plan"] as const).map((field) => (
                            <div className="staff-field" key={field}>
                                <label htmlFor={`soap-${field}`}>
                                    <span className="soap-letter">{field[0].toUpperCase()}</span>
                                    {field.charAt(0).toUpperCase() + field.slice(1)}
                                </label>
                                <textarea
                                    id={`soap-${field}`}
                                    rows={3}
                                    value={soapForm[field]}
                                    readOnly={readOnly}
                                    onChange={(e) => setSoapForm({ ...soapForm, [field]: e.target.value })}
                                    placeholder={`Enter ${field}…`}
                                />
                            </div>
                        ))}
                    </div>
                    {!readOnly && (
                        <div className="card-actions">
                            <button className="staff-btn staff-btn-primary" aria-busy={savingSoap} onClick={handleSaveSoap} disabled={savingSoap}>
                                {savingSoap ? "Saving…" : soapSaved ? "✓ Saved" : "Save SOAP Note"}
                            </button>
                        </div>
                    )}
                </div>
            )}

            {/* Clinical Assessment Tab. Hidden rather than unmounted while another
                tab is open, so switching tabs keeps unsaved edits. (TJ-067b) */}
            <div className="staff-record-panel" hidden={activeTab !== "intake"}>
                <ClinicalAssessment patientId={reservation.patient.id} onDirtyChange={setIntakeDirty} />
            </div>

            {/* History Tab */}
            {activeTab === "history" && (
                pastSessions.length === 0 ? (
                    <div className="staff-panel">
                        <StaffEmpty icon={History} title="No previous sessions" hint="Earlier sessions with this patient appear here." />
                    </div>
                ) : (
                    <div className="staff-table-wrap">
                        <table className="staff-table staff-table-compact staff-table-wide">
                            <thead><tr><th>Date</th><th>Time</th><th>Doctor</th><th>Status</th><th>Injury</th><th>Payment</th><th></th></tr></thead>
                            <tbody>
                                {pastSessions.map((s) => (
                                    <tr key={s.id}>
                                        <td>{formatDate(s.sessionDate)}</td>
                                        <td>{formatTime(s.sessionTime)}</td>
                                        <td><span className="staff-doctor"><span className="staff-doctor-dot" aria-hidden="true" style={{ background: s.doctor?.color ?? s.doctorColorSnapshot ?? undefined }} />{s.doctor?.name ?? s.doctorNameSnapshot ?? "—"}</span></td>
                                        <td><span className="staff-status" style={{ color: STATUS_COLORS[s.status] }}><span className="staff-status-dot" aria-hidden="true" />{STATUS_LABELS[s.status] ?? s.status}</span></td>
                                        <td>{s.injuryPlace || "—"}</td>
                                        <td>{s.paymentType || "—"}</td>
                                        <td><button type="button" className="staff-btn staff-btn-secondary staff-btn-sm" onClick={() => router.push(`/doctor/session/${s.id}`)}>View</button></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )
            )}

            <style jsx>{`
                .header { display: flex; align-items: flex-start; justify-content: space-between; margin-bottom: 1rem; flex-wrap: wrap; gap: 1rem; }
                .header h1 { font-size: var(--staff-size-xl); font-weight: 600; margin: 0; display: flex; align-items: center; gap: 0.6rem; }
                .header-meta { color: rgba(255,255,255,0.5); font-size: var(--staff-size-base); margin-top: 0.2rem; display: flex; gap: 0.5rem; }
                .header-right { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; }
                .status-badge { padding: 0.3rem 0.8rem; border-radius: var(--radius-sm, 2px); font-size: var(--staff-size-sm); font-weight: 600; text-transform: uppercase; letter-spacing: 0.03em; }
                .status-actions { display: flex; gap: 0.35rem; }
                .prev-note-banner { background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); border-left: 3px solid rgba(76,175,147,0.4); border-radius: var(--radius-sm, 2px); padding: 0.65rem 1rem; margin-bottom: 1rem; font-size: var(--staff-size-base); display: flex; flex-direction: column; gap: 0.15rem; }
                .prev-label { font-size: var(--staff-size-xs); text-transform: uppercase; letter-spacing: 0.04em; color: rgba(255,255,255,0.4); font-weight: 600; }
                .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
                .soap-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
                .soap-grid label { display: flex; align-items: center; gap: 0.35rem; }
                .soap-letter { width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center; background: rgba(76,175,147,0.12); color: var(--primary, #4CAF93); border-radius: 2px; font-weight: 700; font-size: var(--staff-size-xs); }
                .readonly-value { margin: 0; padding: 0.5rem 0.7rem; color: rgba(255,255,255,0.7); font-size: var(--staff-size-base); }
                .field-hint { font-size: var(--staff-size-sm); color: rgba(255,255,255,0.35); margin: 0.75rem 0 0; }
                .card-actions { display: flex; justify-content: flex-end; margin-top: 1.25rem; }
                @media (max-width: 640px) { .form-grid, .soap-grid { grid-template-columns: 1fr; } }
            `}</style>
        </div>
    );
}
