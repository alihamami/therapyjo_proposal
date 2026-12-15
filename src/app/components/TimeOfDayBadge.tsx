"use client";

import { useState } from "react";

// A small sky and the period in words, under each staff time box, so a time
// typed with the wrong AM or PM is plain to see before Save. Since TJ-078 a
// session may be booked at any hour, so the server no longer refuses one.
// (TJ-079a, user request 2026-12-14)
//
// The sun and the moon sit at the two ends of one arm that turns once a day
// around the middle of the horizon: 06:00 puts the sun on the left horizon,
// 12:00 overhead, 18:00 on the right horizon. At night the sun is below the
// line, cut off by the edge of the SVG, and the moon is up. Changing the time
// turns the arm, so the sun or moon glides to its new place (the transition
// on .staff-tod-arm in globals.css).

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

function periodOf(minutes: number): { word: string; suffix: "AM" | "PM" } {
    const suffix = minutes < 12 * 60 ? "AM" : "PM";
    if (minutes >= 5 * 60 && minutes < 12 * 60) return { word: "Morning", suffix };
    if (minutes >= 12 * 60 && minutes < 17 * 60) return { word: "Afternoon", suffix };
    if (minutes >= 17 * 60 && minutes < 21 * 60) return { word: "Evening", suffix };
    return { word: "Night", suffix };
}

// The arm's angle in degrees: 0 at 06:00, 90 at noon, 180 at 18:00, 270 at midnight.
function angleOf(minutes: number): number {
    return (((minutes - 6 * 60) / (24 * 60)) * 360 + 360) % 360;
}

// The short way round from one angle to another, so 23:59 to 00:00 is a nudge
// and not a full turn backwards. An exact half turn (the same clock time with
// AM and PM swapped) goes forwards, the way the day runs.
function turnBy(from: number, to: number): number {
    const d = (((to - from) % 360) + 360) % 360;
    return d > 180 ? d - 360 : d;
}

export default function TimeOfDayBadge({ time }: { time: string }) {
    const match = TIME_PATTERN.exec(time ?? "");
    const minutes = match ? Number(match[1]) * 60 + Number(match[2]) : null;
    const target = minutes === null ? null : angleOf(minutes);

    // The angle keeps counting past 360 instead of wrapping, which is what
    // lets the transition always take the short way. It follows `time` by
    // adjusting state during render, React's documented pattern for state
    // that tracks a prop.
    const [angle, setAngle] = useState(target ?? 0);
    const [seen, setSeen] = useState(target);
    if (target !== seen) {
        setSeen(target);
        if (target !== null) setAngle(seen === null ? target : angle + turnBy(angle, target));
    }

    if (minutes === null) return null;
    const { word, suffix } = periodOf(minutes);
    return (
        <span className="staff-tod" aria-live="polite">
            <svg className="staff-tod-sky" viewBox="0 0 44 22" width="44" height="22" aria-hidden="true" focusable="false">
                <path className="staff-tod-track" d="M6 21.5 A16 16 0 0 1 38 21.5" />
                <line className="staff-tod-horizon" x1="1" y1="21.5" x2="43" y2="21.5" />
                <g className="staff-tod-arm" style={{ transform: `rotate(${angle}deg)` }}>
                    <circle className="staff-tod-glow" cx="6" cy="21.5" r="5" />
                    <circle className="staff-tod-sun" cx="6" cy="21.5" r="3" />
                    <path
                        className="staff-tod-moon"
                        transform="translate(38 21.5)"
                        d="M0.9 -2.86 A3 3 0 1 0 0.9 2.86 A3.4 3.4 0 0 1 0.9 -2.86 Z"
                    />
                </g>
            </svg>
            <span>
                <span className="staff-tod-word">{word}</span> ({suffix})
            </span>
        </span>
    );
}
