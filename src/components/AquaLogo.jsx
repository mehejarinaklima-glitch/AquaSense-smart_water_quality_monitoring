import { useId } from "react";

/**
 * AquaSense logo: a water droplet with a sensor pulse running through it,
 * on a teal → blue tile. `wordmark` adds the "AquaSense" name beside it.
 */
export default function AquaLogo({ size = 34, wordmark = false, className = "", textClassName = "" }) {
    const id = useId().replace(/:/g, "");
    const mark = (
        <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="AquaSense logo" className="flex-shrink-0">
            <defs>
                <linearGradient id={`aq-bg-${id}`} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#22d3ee" />
                    <stop offset="1" stopColor="#2563eb" />
                </linearGradient>
                <linearGradient id={`aq-drop-${id}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#ffffff" />
                    <stop offset="1" stopColor="#dbeafe" />
                </linearGradient>
            </defs>
            <rect width="64" height="64" rx="16" fill={`url(#aq-bg-${id})`} />
            <path d="M32 9 C27 16 16 27.5 16 38.5 A16 16 0 0 0 48 38.5 C48 27.5 37 16 32 9 Z" fill={`url(#aq-drop-${id})`} />
            <path d="M20 39 H26.5 L29.5 32 L34 46 L37.5 36 L39.5 39 H44" fill="none" stroke="#1d4ed8" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="38.5" cy="25" r="2.6" fill="#22d3ee" />
        </svg>
    );
    if (!wordmark) return <span className={className}>{mark}</span>;
    return (
        <span className={`inline-flex items-center gap-2.5 ${className}`}>
            {mark}
            <span className={textClassName}>AquaSense</span>
        </span>
    );
}
