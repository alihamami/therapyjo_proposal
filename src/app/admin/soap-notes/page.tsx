"use client";

import { Suspense } from "react";
import SoapNotesDue from "@/app/components/SoapNotesDue";
import StaffSkeleton from "@/app/components/StaffSkeleton";

// The sessions whose SOAP note is still unwritten (TJ-080). The page reads
// ?date= (the dashboard's chip sends it), and useSearchParams needs the
// Suspense boundary to build.
export default function AdminSoapNotesPage() {
    return (
        <Suspense fallback={<StaffSkeleton kind="cards" label="Loading SOAP notes…" />}>
            <SoapNotesDue portal="admin" />
        </Suspense>
    );
}
