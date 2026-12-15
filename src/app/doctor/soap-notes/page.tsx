"use client";

import { Suspense } from "react";
import SoapNotesDue from "@/app/components/SoapNotesDue";
import StaffSkeleton from "@/app/components/StaffSkeleton";

// The sessions whose SOAP note is still unwritten (TJ-080), opened on the
// doctor's own. The page reads ?date= (the dashboard's chip sends it), and
// useSearchParams needs the Suspense boundary to build.
export default function DoctorSoapNotesPage() {
    return (
        <Suspense fallback={<StaffSkeleton kind="cards" label="Loading SOAP notes…" />}>
            <SoapNotesDue portal="doctor" />
        </Suspense>
    );
}
