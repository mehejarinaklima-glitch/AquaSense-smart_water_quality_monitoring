// Isometric 3D drawings of the five AquaSense parts: water & probes, ESP32 board,
// Firebase cloud, water dataset and the AquaSense laptop. Plain SVG, no images.
import { useId } from "react";

const C30 = 0.866;

/** Isometric projection: (x, y, z) in units → [px, py] in the SVG. */
const iso = (ox, oy, S) => (x, y, z = 0) => [ox + (x - y) * C30 * S, oy + (x + y) * 0.5 * S - z * S];
const pts = (list) => list.map((p) => p.join(",")).join(" ");

function Box({ P, x, y, z, w, d, h, top, left, right, stroke }) {
    return (
        <g>
            <polygon points={pts([P(x + w, y, z + h), P(x + w, y + d, z + h), P(x + w, y + d, z), P(x + w, y, z)])} fill={right} />
            <polygon points={pts([P(x, y + d, z + h), P(x + w, y + d, z + h), P(x + w, y + d, z), P(x, y + d, z)])} fill={left} />
            <polygon points={pts([P(x, y, z + h), P(x + w, y, z + h), P(x + w, y + d, z + h), P(x, y + d, z + h)])} fill={top} stroke={stroke || "none"} strokeWidth="1" strokeLinejoin="round" />
        </g>
    );
}

function Cyl({ P, S, x, y, z, r, h, body, top, stroke, sw = 1.5 }) {
    const [cx, ty] = P(x, y, z + h);
    const [, by] = P(x, y, z);
    const rx = r * S * 1.2247, ry = r * S * 0.7071;
    return (
        <g>
            <path d={`M${cx - rx},${ty} L${cx - rx},${by} A${rx},${ry} 0 0 0 ${cx + rx},${by} L${cx + rx},${ty} Z`} fill={body} stroke={stroke || "none"} strokeWidth={sw} />
            <ellipse cx={cx} cy={ty} rx={rx} ry={ry} fill={top} stroke={stroke || "none"} strokeWidth={sw} />
        </g>
    );
}

/* ── 1. Water sample with probes ── */
export function WaterProbes() {
    const id = useId().replace(/:/g, "");
    const S = 22, P = iso(100, 152, S);
    const probes = [[-0.62, -0.62, "#ef4444", "pH"], [0.62, -0.62, "#f59e0b", "TDS"], [-0.62, 0.62, "#10b981", "NTU"], [0.62, 0.62, "#6366f1", "°C"]];
    const [wx, wTop] = P(0, 0, 2.0);
    return (
        <svg viewBox="0 0 200 180" className="iso-obj" aria-hidden="true">
            <defs>
                <linearGradient id={`wb-${id}`} x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0" stopColor="#1d4ed8" /><stop offset=".55" stopColor="#38bdf8" /><stop offset="1" stopColor="#1e40af" />
                </linearGradient>
                <linearGradient id={`gl-${id}`} x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0" stopColor="#e0f2fe" stopOpacity=".35" /><stop offset=".3" stopColor="#ffffff" stopOpacity=".08" /><stop offset="1" stopColor="#bae6fd" stopOpacity=".3" />
                </linearGradient>
            </defs>
            {/* water */}
            <Cyl P={P} S={S} x={0} y={0} z={0.08} r={1.52} h={1.92} body={`url(#wb-${id})`} top="#7dd3fc" />
            <ellipse cx={wx} cy={wTop} rx={1.52 * S * 1.2247 * 0.55} ry={1.52 * S * 0.7071 * 0.55} fill="none" stroke="#e0f2fe" strokeOpacity=".7" strokeWidth="1.2" />
            {/* probes */}
            {probes.map(([dx, dy, c, label]) => {
                const a = P(dx, dy, 0.6), b = P(dx, dy, 4.3);
                return (
                    <g key={label}>
                        <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="#cbd5e1" strokeWidth="4" strokeLinecap="round" />
                        <line x1={a[0] + 1} y1={a[1]} x2={b[0] + 1} y2={b[1]} stroke="#64748b" strokeWidth="1.2" />
                        <rect x={b[0] - 6} y={b[1] - 11} width="12" height="13" rx="3" fill={c} />
                        <path d={`M${b[0]},${b[1] - 11} C ${b[0]} ${b[1] - 30}, ${b[0] + (dx - dy) * 30} ${b[1] - 34}, ${b[0] + (dx - dy) * 46} ${b[1] - 40}`} fill="none" stroke="#334155" strokeWidth="2.2" strokeLinecap="round" />
                    </g>
                );
            })}
            {/* glass */}
            <Cyl P={P} S={S} x={0} y={0} z={0} r={1.62} h={3.25} body={`url(#gl-${id})`} top="rgba(224,242,254,.18)" stroke="rgba(148,197,235,.95)" />
            <line x1={P(0, 0, 0)[0] - 36} y1={P(0, 0, 2.9)[1] + 6} x2={P(0, 0, 0)[0] - 36} y2={P(0, 0, 0.6)[1]} stroke="#ffffff" strokeOpacity=".55" strokeWidth="3" strokeLinecap="round" />
            {/* measuring marks */}
            {[1.0, 1.6, 2.2].map((z) => <line key={z} x1={P(0, 0, 0)[0] + 30} y1={P(0, 0, z)[1] + 12} x2={P(0, 0, 0)[0] + 38} y2={P(0, 0, z)[1] + 10} stroke="#bae6fd" strokeWidth="1.2" />)}
        </svg>
    );
}

/* ── 2. ESP32 development board ── */
export function Esp32Board() {
    const id = useId().replace(/:/g, "");
    const S = 20, P = iso(81, 56, S);
    const gold = { top: "#f0c862", left: "#a77d22", right: "#8c6a1c" };
    const pins = [];
    for (let i = 0; i < 13; i++) {
        pins.push(<Box key={`a${i}`} P={P} x={0.3 + i * 0.36} y={0.1} z={0.26} w={0.18} d={0.18} h={0.12} {...gold} />);
        pins.push(<Box key={`b${i}`} P={P} x={0.3 + i * 0.36} y={2.72} z={0.26} w={0.18} d={0.18} h={0.12} {...gold} />);
    }
    const tm = (x, y, z) => { const [tx, ty] = P(x, y, z); return `matrix(${C30},0.5,${-C30},0.5,${tx},${ty})`; };
    // PCB antenna: a zigzag trace across the module's antenna area
    const zig = [];
    for (let k = 0; k <= 8; k++) {
        const y = 0.75 + k * 0.2;
        zig.push(P(k % 2 ? 1.2 : 0.72, y, 0.35), P(k % 2 ? 1.2 : 0.72, y + 0.2, 0.35));
    }
    return (
        <svg viewBox="0 0 200 180" className="iso-obj" aria-hidden="true">
            <defs>
                <linearGradient id={`sh-${id}`} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#f8fafc" /><stop offset=".5" stopColor="#cbd5e1" /><stop offset="1" stopColor="#94a3b8" />
                </linearGradient>
            </defs>
            {/* PCB */}
            <Box P={P} x={0} y={0} z={0} w={5.2} d={3} h={0.26} top="#18222f" left="#0c121b" right="#070b11" stroke="#2b3a4d" />
            {pins}
            {/* WROOM module: antenna area + metal shield */}
            <Box P={P} x={0.55} y={0.55} z={0.26} w={0.85} d={1.9} h={0.08} top="#0b1220" left="#050a12" right="#050a12" />
            <polyline points={pts(zig)} fill="none" stroke="#d4a94a" strokeWidth="1.4" strokeLinejoin="round" />
            <Box P={P} x={1.4} y={0.55} z={0.26} w={1.9} d={1.9} h={0.24} top={`url(#sh-${id})`} left="#94a3b8" right="#64748b" />
            <g transform={tm(1.75, 1.95, 0.5)}><text fontSize="8.5" fontWeight="700" fill="#334155" fontFamily="Helvetica, Arial, sans-serif">ESP32</text></g>
            <g transform={tm(1.75, 2.25, 0.5)}><text fontSize="5" fontWeight="600" fill="#475569" fontFamily="Helvetica, Arial, sans-serif">WROOM-32</text></g>
            {/* USB-UART chip, regulator, buttons, LED, micro-USB */}
            <Box P={P} x={3.6} y={1.05} z={0.26} w={0.75} d={0.9} h={0.1} top="#0f141b" left="#05080c" right="#05080c" />
            <Box P={P} x={3.6} y={0.45} z={0.26} w={0.4} d={0.35} h={0.12} top="#1f2937" left="#111827" right="#0b1220" />
            <Box P={P} x={4.45} y={0.35} z={0.26} w={0.4} d={0.4} h={0.14} top="#e5e7eb" left="#9ca3af" right="#6b7280" />
            <Box P={P} x={4.45} y={2.25} z={0.26} w={0.4} d={0.4} h={0.14} top="#e5e7eb" left="#9ca3af" right="#6b7280" />
            <Box P={P} x={4.85} y={1.15} z={0.22} w={0.55} d={0.7} h={0.22} top="#e2e8f0" left="#94a3b8" right="#64748b" />
            {(() => { const [lx, ly] = P(4.0, 2.25, 0.27); return <g><circle cx={lx} cy={ly} r="5" fill="#ef4444" opacity=".25" /><circle cx={lx} cy={ly} r="2.4" fill="#ef4444" /></g>; })()}
            <g transform={tm(3.62, 2.75, 0.27)}><text fontSize="3.6" fill="#94a3b8" fontFamily="Helvetica, Arial, sans-serif">EN</text></g>
        </svg>
    );
}

/* ── 3. Firebase cloud database ── */
export function CloudDb() {
    const id = useId().replace(/:/g, "");
    const S = 20, P = iso(100, 150, S);
    return (
        <svg viewBox="0 0 200 180" className="iso-obj" aria-hidden="true">
            <defs>
                <radialGradient id={`cl-${id}`} cx="40%" cy="30%" r="75%">
                    <stop offset="0" stopColor="#ffffff" /><stop offset=".65" stopColor="#e0ecff" /><stop offset="1" stopColor="#b9cff3" />
                </radialGradient>
                <linearGradient id={`db-${id}`} x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0" stopColor="#b45309" /><stop offset=".45" stopColor="#fbbf24" /><stop offset="1" stopColor="#92400e" />
                </linearGradient>
            </defs>
            {/* cloud */}
            <g stroke="#94a3b8" strokeOpacity=".55" strokeWidth="1.2" fill={`url(#cl-${id})`}>
                <circle cx="62" cy="66" r="24" /><circle cx="138" cy="64" r="26" /><circle cx="100" cy="46" r="34" />
                <rect x="50" y="62" width="100" height="30" rx="15" />
            </g>
            <path d="M54 92 H146" stroke="#b9cff3" strokeWidth="2" />
            {/* sync arrows */}
            <g fill="none" stroke="#2563eb" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M86 58 a14 14 0 0 1 24 -6" /><path d="M106 46 l5 6 l-7 2" />
                <path d="M114 66 a14 14 0 0 1 -24 6" /><path d="M94 78 l-5 -6 l7 -2" />
            </g>
            {/* database discs */}
            {[0, 1, 2].map((i) => (
                <Cyl key={i} P={P} S={S} x={0} y={0} z={i * 0.72} r={1.35} h={0.58} body={`url(#db-${id})`} top="#fde68a" stroke="#92400e" sw={0.8} />
            ))}
            {/* beam from cloud to database */}
            <line x1="100" y1="94" x2="100" y2="104" stroke="#f59e0b" strokeWidth="2" strokeDasharray="3 3" />
        </svg>
    );
}

/* ── 4. Water dataset (stacked data sheets) ── */
export function DataSheets() {
    const S = 19, P = iso(88, 52, S);
    const rows = [[1, "#ef4444"], [2, "#ef4444"], [3, "#10b981"], [4, "#10b981"], [5, "#10b981"], [6, "#f59e0b"]];
    const sheet = (dx, dy, z, shade) => (
        <g>
            <Box P={P} x={dx} y={dy} z={z} w={5} d={3.7} h={0.08} top={shade} left="#cbd5e1" right="#94a3b8" stroke="#cbd5e1" />
        </g>
    );
    const cell = (x, y, w, z, fill) => <polygon points={pts([P(x, y, z), P(x + w, y, z), P(x + w, y + 0.16, z), P(x, y + 0.16, z)])} fill={fill} />;
    const z = 0.62;
    return (
        <svg viewBox="0 0 200 180" className="iso-obj" aria-hidden="true">
            {sheet(0.35, 0.35, 0, "#e2e8f0")}
            {sheet(0.18, 0.18, 0.3, "#f1f5f9")}
            {sheet(0, 0, z - 0.08, "#ffffff")}
            {/* header */}
            <polygon points={pts([P(0, 0, z), P(5, 0, z), P(5, 0.6, z), P(0, 0.6, z)])} fill="#2563eb" />
            {[0.35, 1.35, 2.35, 3.35].map((x) => <g key={x}>{cell(x, 0.22, 0.55, z, "#bfdbfe")}</g>)}
            {/* rows */}
            {rows.map(([r, dot]) => (
                <g key={r}>
                    {r % 2 === 0 && <polygon points={pts([P(0, 0.6 + r * 0.48 - 0.24, z), P(5, 0.6 + r * 0.48 - 0.24, z), P(5, 0.6 + r * 0.48 + 0.24, z), P(0, 0.6 + r * 0.48 + 0.24, z)])} fill="#f1f5f9" />}
                    {cell(0.35, 0.52 + r * 0.48, 0.7, z, "#94a3b8")}
                    {cell(1.35, 0.52 + r * 0.48, 0.5, z, "#cbd5e1")}
                    {cell(2.35, 0.52 + r * 0.48, 0.6, z, "#cbd5e1")}
                    {cell(3.35, 0.52 + r * 0.48, 0.45, z, "#cbd5e1")}
                    {(() => { const [cx, cy] = P(4.45, 0.6 + r * 0.48, z); return <ellipse cx={cx} cy={cy} rx="3.4" ry="2" fill={dot} />; })()}
                </g>
            ))}
            {/* CSV badge */}
            <g transform={`translate(${P(5, 3.7, z)[0] - 6} ${P(5, 3.7, z)[1] - 2})`}>
                <rect width="30" height="16" rx="4" fill="#10b981" />
                <text x="15" y="11.5" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#fff" fontFamily="Helvetica, Arial, sans-serif">CSV</text>
            </g>
        </svg>
    );
}

/* ── 5. Laptop running AquaSense ── */
export function AquaLaptop() {
    const id = useId().replace(/:/g, "");
    const S = 17, P = iso(92, 104, S);
    const W = 6, D = 4, H = 0.22, back = 0.85, up = 4.3;
    const [tx, ty] = P(0, -back, H + up);
    // screen plane: x along the laptop's width, y down the screen
    const vx = P(0, 0, H)[0] - tx, vy = P(0, 0, H)[1] - ty;
    const L = Math.hypot(vx, vy);
    const screenM = `matrix(${C30},0.5,${vx / L},${vy / L},${tx},${ty})`;
    const sw = W * S, sh = L;
    const keys = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 10; c++) {
        const x = 0.45 + c * 0.5, y = 0.35 + r * 0.42;
        keys.push(<polygon key={`${r}-${c}`} points={pts([P(x, y, H), P(x + 0.4, y, H), P(x + 0.4, y + 0.32, H), P(x, y + 0.32, H)])} fill="#475569" />);
    }
    return (
        <svg viewBox="0 0 200 180" className="iso-obj" aria-hidden="true">
            <defs>
                <linearGradient id={`lt-${id}`} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#22d3ee" /><stop offset="1" stopColor="#2563eb" />
                </linearGradient>
            </defs>
            {/* base */}
            <Box P={P} x={0} y={0} z={0} w={W} d={D} h={H} top="#cbd5e1" left="#94a3b8" right="#64748b" />
            {keys}
            <polygon points={pts([P(2.2, 2.3, H), P(3.8, 2.3, H), P(3.8, 3.5, H), P(2.2, 3.5, H)])} fill="#b6c2d3" />
            {/* screen lid */}
            <polygon points={pts([P(0, 0, H), P(W, 0, H), P(W, -back, H + up), P(0, -back, H + up)])} fill="#1e293b" />
            <g transform={screenM}>
                <rect x="4" y="4" width={sw - 8} height={sh - 8} rx="2" fill="#0b1f3a" />
                <rect x="10" y="10" width="15" height="15" rx="4" fill={`url(#lt-${id})`} />
                <path d="M17.5 12.5 C16 14.5 13.5 17 13.5 19 A4 4 0 0 0 21.5 19 C21.5 17 19 14.5 17.5 12.5 Z" fill="#fff" />
                <text x="29" y="21.5" fontSize="9" fontWeight="700" fill="#ffffff" fontFamily="Helvetica, Arial, sans-serif">AquaSense</text>
                <rect x={sw - 32} y="32" width="22" height="10" rx="5" fill="#10b981" opacity=".25" stroke="#34d399" strokeWidth=".8" />
                <text x={sw - 21} y="39.3" textAnchor="middle" fontSize="5" fontWeight="700" fill="#a7f3d0" fontFamily="Helvetica, Arial, sans-serif">SAFE</text>
                <polyline points={`10,${sh - 16} 24,${sh - 26} 36,${sh - 22} 50,${sh - 36} 64,${sh - 30} 78,${sh - 42} 92,${sh - 38}`} fill="none" stroke="#22d3ee" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
                {[0, 1, 2].map((i) => <rect key={i} x={10 + i * 18} y={32} width="14" height="9" rx="2" fill="#123a66" />)}
            </g>
        </svg>
    );
}
