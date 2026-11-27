import { useEffect, useRef } from "react";

/**
 * SVG Radial Gauge with animated arc and color zones.
 * Props:
 *   value: current numeric value
 *   min: minimum range
 *   max: maximum range
 *   label: parameter name (e.g. "pH")
 *   unit: unit string (e.g. "NTU")
 *   safeMin: lower safe boundary (optional, defaults to min)
 *   safeMax: upper safe boundary
 *   size: SVG width/height (default 160)
 */
export default function GaugeChart({
    value,
    min = 0,
    max = 14,
    label = "",
    unit = "",
    safeMin,
    safeMax,
    size = 160,
}) {
    const pathRef = useRef(null);
    const cx = size / 2;
    const cy = size / 2;
    const r = size * 0.37;
    const strokeW = size * 0.065;

    // Arc angles: start at 135°, sweep 270°
    const startAngle = 135;
    const sweepAngle = 270;
    const endAngle = startAngle + sweepAngle;

    function angleToXY(angle) {
        const rad = (angle * Math.PI) / 180;
        return {
            x: cx + r * Math.cos(rad),
            y: cy + r * Math.sin(rad),
        };
    }

    function describeArc(start, end) {
        const s = angleToXY(start);
        const e = angleToXY(end);
        const largeArc = end - start > 180 ? 1 : 0;
        return `M ${s.x} ${s.y} A ${r} ${r} 0 ${largeArc} 1 ${e.x} ${e.y}`;
    }

    // Clamp value
    const clamped = Math.max(min, Math.min(max, value));
    const pct = (clamped - min) / (max - min);
    const valueAngle = startAngle + pct * sweepAngle;

    // Determine color based on safe range
    const effectiveSafeMin = safeMin ?? min;
    const isInSafe = value >= effectiveSafeMin && value <= safeMax;
    const isBorderline = !isInSafe && (
        (value >= effectiveSafeMin - (max - min) * 0.1 && value < effectiveSafeMin) ||
        (value > safeMax && value <= safeMax + (max - min) * 0.1)
    );

    const valueColor = isInSafe ? "var(--success)" : isBorderline ? "var(--accent-amber)" : "var(--danger)";

    // Safe zone arc (green background)
    const safeStartPct = (effectiveSafeMin - min) / (max - min);
    const safeEndPct = (safeMax - min) / (max - min);
    const safeStartAngle = startAngle + safeStartPct * sweepAngle;
    const safeEndAngle = startAngle + safeEndPct * sweepAngle;

    useEffect(() => {
        if (pathRef.current) {
            const totalLength = pathRef.current.getTotalLength();
            pathRef.current.style.strokeDasharray = `${totalLength}`;
            pathRef.current.style.strokeDashoffset = `${totalLength}`;
            requestAnimationFrame(() => {
                pathRef.current.style.transition = "stroke-dashoffset 1.2s cubic-bezier(0.4, 0, 0.2, 1)";
                pathRef.current.style.strokeDashoffset = `${totalLength * (1 - pct)}`;
            });
        }
    }, [pct]);

    return (
        <div className="flex flex-col items-center">
            <svg width={size} height={size * 0.8} viewBox={`0 0 ${size} ${size * 0.85}`}>
                {/* Background track */}
                <path
                    d={describeArc(startAngle, endAngle)}
                    fill="none"
                    stroke="var(--bg-tertiary)"
                    strokeWidth={strokeW}
                    strokeLinecap="round"
                />

                {/* Safe zone highlight */}
                <path
                    d={describeArc(safeStartAngle, safeEndAngle)}
                    fill="none"
                    stroke="var(--success-border)"
                    strokeWidth={strokeW}
                    strokeLinecap="round"
                />

                {/* Value arc */}
                <path
                    ref={pathRef}
                    d={describeArc(startAngle, endAngle)}
                    fill="none"
                    stroke={valueColor}
                    strokeWidth={strokeW}
                    strokeLinecap="round"
                />

                {/* Center value */}
                <text
                    x={cx}
                    y={cy - 4}
                    textAnchor="middle"
                    fill="var(--text-primary)"
                    fontSize={size * 0.18}
                    fontWeight="650"
                    fontFamily="Inter, sans-serif"
                >
                    {typeof value === "number" ? value.toFixed(1) : value}
                </text>
                <text
                    x={cx}
                    y={cy + size * 0.1}
                    textAnchor="middle"
                    fill="var(--text-muted)"
                    fontSize={size * 0.075}
                    fontFamily="Inter, sans-serif"
                >
                    {unit}
                </text>

                {/* Min/Max labels */}
                <text
                    x={angleToXY(startAngle).x + 4}
                    y={angleToXY(startAngle).y + 14}
                    textAnchor="start"
                    fill="var(--text-muted)"
                    fontSize={size * 0.06}
                    fontFamily="Inter, sans-serif"
                >
                    {min}
                </text>
                <text
                    x={angleToXY(endAngle).x - 4}
                    y={angleToXY(endAngle).y + 14}
                    textAnchor="end"
                    fill="var(--text-muted)"
                    fontSize={size * 0.06}
                    fontFamily="Inter, sans-serif"
                >
                    {max}
                </text>
            </svg>
            <p
                className="text-[12.5px] font-medium -mt-1 flex items-center gap-1.5"
                style={{ color: "var(--text-secondary)" }}
            >
                <span className="w-2 h-2 rounded-full" style={{ background: valueColor }} />
                {label}
            </p>
        </div>
    );
}
