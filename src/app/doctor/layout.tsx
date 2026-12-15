"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import StaffShell, { type StaffNavEntry } from "@/app/components/StaffShell";

export default function DoctorLayout({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const [soapDue, setSoapDue] = useState(0);

    // The doctor's own SOAP notes still unwritten today once their session is
    // over, refreshed on every page change like the admin's counts. (TJ-080)
    useEffect(() => {
        fetch("/api/reservations/soap-due?count=1")
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => setSoapDue(typeof data?.due === "number" ? data.due : 0))
            .catch(() => {});
    }, [pathname]);

    const nav: StaffNavEntry[] = [
        { label: "My Schedule", href: "/doctor", match: ["/doctor/session"] },
        { label: "SOAP Notes", href: "/doctor/soap-notes", badge: soapDue },
        { label: "Patients", href: "/doctor/patients", match: ["/doctor/patients"] },
        { label: "Notes", href: "/doctor/notes", match: ["/doctor/notes"] },
        { label: "My Profile", href: "/doctor/profile", match: ["/doctor/profile"] },
    ];

    return <StaffShell home="/doctor" nav={nav} fallbackName="Doctor">{children}</StaffShell>;
}
