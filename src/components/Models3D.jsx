// True 3D models (CSS 3D, no libraries) of the five AquaSense parts.
// Each model is centred on (0, 0, 0) so it can be turned all the way round.
// Axes: x → right, y → down (negative is up), z → towards the viewer.

const px = (n) => `${n}px`;

/** One flat face, centred on the group origin. */
function Face({ w, h, t, bg, children, node, className = "" }) {
    return (
        <div className={`m-face ${className}`} style={{ width: px(w), height: px(h), left: px(-w / 2), top: px(-h / 2), transform: t, background: bg }}>
            {node ?? children}
        </div>
    );
}

/** A box of size w (x) × h (y) × d (z) at position `at`. `f` gives each face a background or content. */
function Cuboid({ w, h, d, at = [0, 0, 0], rot = "", f = {} }) {
    const get = (k) => f[k] ?? f.all ?? "#64748b";
    const face = (k) => { const v = get(k); return typeof v === "string" ? { bg: v } : v; };
    return (
        <div className="m-g" style={{ transform: `translate3d(${px(at[0])}, ${px(at[1])}, ${px(at[2])}) ${rot}` }}>
            <Face w={w} h={h} t={`translateZ(${px(d / 2)})`} {...face("front")} />
            <Face w={w} h={h} t={`translateZ(${px(-d / 2)}) rotateY(180deg)`} {...face("back")} />
            <Face w={d} h={h} t={`translateX(${px(w / 2)}) rotateY(90deg)`} {...face("right")} />
            <Face w={d} h={h} t={`translateX(${px(-w / 2)}) rotateY(-90deg)`} {...face("left")} />
            <Face w={w} h={d} t={`translateY(${px(-h / 2)}) rotateX(90deg)`} {...face("top")} />
            <Face w={w} h={d} t={`translateY(${px(h / 2)}) rotateX(-90deg)`} {...face("bottom")} />
        </div>
    );
}

/** A cylinder of radius r and height h (along y), made of n side panels. */
function Cylinder({ r, h, n = 22, at = [0, 0, 0], side, top, bottom, panelClass = "" }) {
    const pw = 2 * r * Math.tan(Math.PI / n) + 0.8;
    const disc = (v) => (typeof v === "string" ? { bg: v } : v || {});
    return (
        <div className="m-g" style={{ transform: `translate3d(${px(at[0])}, ${px(at[1])}, ${px(at[2])})` }}>
            {Array.from({ length: n }, (_, i) => (
                <Face key={i} w={pw} h={h} className={panelClass} t={`rotateY(${(i * 360) / n}deg) translateZ(${px(r)})`}
                    bg={typeof side === "function" ? side(i, n) : side} />
            ))}
            {top !== null && <Face w={2 * r} h={2 * r} className="m-disc" t={`translateY(${px(-h / 2)}) rotateX(90deg)`} {...disc(top)} />}
            {bottom !== null && <Face w={2 * r} h={2 * r} className="m-disc" t={`translateY(${px(h / 2)}) rotateX(-90deg)`} {...disc(bottom)} />}
        </div>
    );
}

/* Shade a cylinder's side so it looks lit from the front-left. */
const shade = (light, dark) => (i, n) => {
    const a = (i / n) * Math.PI * 2;
    const k = (Math.cos(a - 0.6) + 1) / 2; // 0..1
    return `color-mix(in srgb, ${light} ${Math.round(k * 100)}%, ${dark})`;
};

/* ── ESP32 dev board ── */
function Esp32TopArt() {
    const pins = [];
    for (let i = 0; i < 15; i++) {
        pins.push(<rect key={`a${i}`} x={8 + i * 9} y="4" width="5" height="5" rx="1" fill="#e5b850" />);
        pins.push(<rect key={`b${i}`} x={8 + i * 9} y="81" width="5" height="5" rx="1" fill="#e5b850" />);
    }
    return (
        <svg viewBox="0 0 150 90" width="100%" height="100%" preserveAspectRatio="none">
            <rect width="150" height="90" fill="#18222f" />
            {pins}
            <rect x="12" y="16" width="26" height="58" fill="#0b1220" />
            <path d="M16 20 h18 M16 20 v8 h18 v8 h-18 v8 h18 v8 h-18 v8 h18" fill="none" stroke="#d4a94a" strokeWidth="1.6" />
            <rect x="96" y="32" width="20" height="24" rx="1.5" fill="#0b0f14" stroke="#334155" />
            <circle cx="104" cy="66" r="2.6" fill="#ef4444" />
            <rect x="122" y="14" width="10" height="10" rx="2" fill="#e5e7eb" /><rect x="122" y="66" width="10" height="10" rx="2" fill="#e5e7eb" />
        </svg>
    );
}
export function Esp32Model() {
    const edge = "#0c121b";
    return (
        <div className="m-model">
            {/* PCB */}
            <Cuboid w={150} h={6} d={90} f={{ all: edge, top: { node: <Esp32TopArt /> }, bottom: "#0a0f17" }} />
            {/* metal shield of the WROOM module */}
            <Cuboid w={60} h={9} d={56} at={[-12, -7.5, 0]} f={{
                all: "#94a3b8", front: "#a3adbb", right: "#7c8797",
                top: { bg: "linear-gradient(135deg,#f1f5f9,#cbd5e1 55%,#94a3b8)", children: <div className="m-label"><b>ESP32</b><span>WROOM-32</span></div> },
            }} />
            {/* USB-UART chip, micro-USB, buttons */}
            <Cuboid w={20} h={4} d={24} at={[31, -5, 0]} f={{ all: "#0b0f14", top: "#111827" }} />
            <Cuboid w={14} h={8} d={16} at={[70, -6, 0]} f={{ all: "#94a3b8", top: "#e2e8f0", right: "#475569" }} />
            <Cuboid w={9} h={5} d={9} at={[52, -5.5, -28]} f={{ all: "#cbd5e1", top: "#f1f5f9" }} />
            <Cuboid w={9} h={5} d={9} at={[52, -5.5, 28]} f={{ all: "#cbd5e1", top: "#f1f5f9" }} />
            {/* pin headers underneath */}
            <Cuboid w={136} h={9} d={6} at={[0, 7.5, -39]} f={{ all: "#111827", bottom: "repeating-linear-gradient(90deg,#d4a94a 0 3px,#111827 3px 9px)" }} />
            <Cuboid w={136} h={9} d={6} at={[0, 7.5, 39]} f={{ all: "#111827", bottom: "repeating-linear-gradient(90deg,#d4a94a 0 3px,#111827 3px 9px)" }} />
        </div>
    );
}

/* ── Beaker of water with probes ── */
export function BeakerModel() {
    const probes = [[-18, -18, "#ef4444"], [18, -18, "#f59e0b"], [-18, 18, "#10b981"], [18, 18, "#6366f1"]];
    return (
        <div className="m-model">
            {/* water */}
            <Cylinder r={42} h={66} at={[0, 22, 0]} side={shade("#38bdf8", "#1d4ed8")} top="radial-gradient(circle at 40% 40%, #bae6fd, #38bdf8 70%)" bottom="#1e40af" />
            {/* probes */}
            {probes.map(([x, z, c]) => (
                <div key={`${x}${z}`}>
                    <Cuboid w={6} h={140} d={6} at={[x, -22, z]} f={{ all: "#cbd5e1", right: "#94a3b8", left: "#e2e8f0" }} />
                    <Cuboid w={13} h={14} d={13} at={[x, -97, z]} f={{ all: c, top: `color-mix(in srgb, ${c} 70%, white)` }} />
                    <Cuboid w={7} h={14} d={7} at={[x, 42, z]} f={{ all: "#1d4ed8" }} />
                </div>
            ))}
            {/* glass: open top, rim ring */}
            <Cylinder r={47} h={112} at={[0, 0, 0]} panelClass="m-glass" side="rgba(186,230,253,.16)" top={null} bottom="rgba(186,230,253,.25)" />
            <Face w={96} h={96} className="m-rim" t="translateY(-56px) rotateX(90deg)" bg="transparent" />
        </div>
    );
}

/* ── Firebase cloud database ── */
export function CloudModel() {
    const gold = shade("#fcd34d", "#b45309");
    return (
        <div className="m-model">
            {[0, 1, 2].map((i) => (
                <Cylinder key={i} r={48} h={22} at={[0, 34 - i * 28, 0]} side={gold}
                    top={{ bg: "radial-gradient(circle, #fef3c7 0 30%, #fde68a 31% 60%, #fcd34d 61%)" }} bottom="#92400e" />
            ))}
            {/* cloud floating above, always facing the viewer */}
            <div className="m-g" style={{ transform: "translate3d(0px, -62px, 0px) rotateY(calc(var(--mry) * -1)) rotateX(calc(var(--mrx) * -1))" }}>
                <svg viewBox="0 0 140 80" width="140" height="80" style={{ position: "absolute", left: -70, top: -40 }}>
                    <g fill="#eef4ff" stroke="#94a3b8" strokeWidth="1.5">
                        <circle cx="42" cy="46" r="20" /><circle cx="98" cy="44" r="22" /><circle cx="70" cy="32" r="28" /><rect x="30" y="44" width="80" height="26" rx="13" />
                    </g>
                    <g fill="none" stroke="#2563eb" strokeWidth="2.4" strokeLinecap="round"><path d="M58 42 a12 12 0 0 1 20 -5" /><path d="M82 50 a12 12 0 0 1 -20 5" /></g>
                </svg>
            </div>
        </div>
    );
}

/* ── Water dataset: a stack of data sheets ── */
function SheetArt() {
    const rows = [["#ef4444"], ["#ef4444"], ["#10b981"], ["#10b981"], ["#10b981"], ["#f59e0b"]];
    return (
        <svg viewBox="0 0 140 100" width="100%" height="100%" preserveAspectRatio="none">
            <rect width="140" height="100" fill="#ffffff" />
            <rect width="140" height="16" fill="#2563eb" />
            {["Time", "pH", "TDS", "NTU", "°C"].map((t, i) => <text key={t} x={6 + i * 26} y="11" fontSize="7" fontWeight="700" fill="#fff" fontFamily="Helvetica, Arial, sans-serif">{t}</text>)}
            {rows.map(([c], r) => (
                <g key={r}>
                    {r % 2 === 1 && <rect y={16 + r * 13} width="140" height="13" fill="#f1f5f9" />}
                    {[0, 1, 2, 3].map((k) => <rect key={k} x={6 + k * 26} y={20 + r * 13} width={k === 0 ? 18 : 14} height="5" rx="1" fill={k === 0 ? "#94a3b8" : "#cbd5e1"} />)}
                    <circle cx="128" cy={22.5 + r * 13} r="3" fill={c} />
                </g>
            ))}
        </svg>
    );
}
export function DatasetModel() {
    const paper = { all: "#e2e8f0", front: "#cbd5e1", right: "#b6c2d3" };
    return (
        <div className="m-model">
            <Cuboid w={140} h={3} d={100} at={[8, 14, 8]} rot="rotateY(6deg)" f={{ ...paper, top: "#f1f5f9" }} />
            <Cuboid w={140} h={3} d={100} at={[4, 6, 4]} rot="rotateY(3deg)" f={{ ...paper, top: "#f8fafc" }} />
            <Cuboid w={140} h={3} d={100} at={[0, -2, 0]} f={{ ...paper, top: { node: <SheetArt /> }, bottom: "#f8fafc" }} />
            <Cuboid w={30} h={4} d={14} at={[48, -5, 40]} f={{ all: "#059669", top: { bg: "#10b981", children: <span className="m-tag">CSV</span> } }} />
        </div>
    );
}

/* ── Laptop running AquaSense ── */
function KeyboardArt() {
    const keys = [];
    for (let r = 0; r < 5; r++) for (let c = 0; c < 13; c++) keys.push(<rect key={`${r}${c}`} x={10 + c * 11} y={8 + r * 10} width="9" height="8" rx="1.5" fill="#334155" />);
    return (
        <svg viewBox="0 0 160 110" width="100%" height="100%" preserveAspectRatio="none">
            <rect width="160" height="110" fill="#cbd5e1" />
            {keys}
            <rect x="56" y="64" width="48" height="34" rx="4" fill="#b6c2d3" />
        </svg>
    );
}
function ScreenArt() {
    return (
        <svg viewBox="0 0 150 96" width="100%" height="100%" preserveAspectRatio="none">
            <rect width="150" height="96" fill="#0b1f3a" />
            <rect x="8" y="8" width="16" height="16" rx="4" fill="#22a7e8" />
            <path d="M16 10.5 C14.5 12.5 12 15 12 17 A4 4 0 0 0 20 17 C20 15 17.5 12.5 16 10.5 Z" fill="#fff" />
            <text x="29" y="20" fontSize="10" fontWeight="700" fill="#fff" fontFamily="Helvetica, Arial, sans-serif">AquaSense</text>
            <rect x="112" y="10" width="28" height="12" rx="6" fill="rgba(16,185,129,.25)" stroke="#34d399" />
            <text x="126" y="18.5" textAnchor="middle" fontSize="6.5" fontWeight="700" fill="#a7f3d0" fontFamily="Helvetica, Arial, sans-serif">SAFE</text>
            {[0, 1, 2].map((i) => <rect key={i} x={8 + i * 46} y="32" width="40" height="18" rx="3" fill="#123a66" />)}
            <polyline points="10,86 30,74 46,78 64,62 82,68 100,54 118,60 140,48" fill="none" stroke="#22d3ee" strokeWidth="2.2" strokeLinejoin="round" />
        </svg>
    );
}
export function LaptopModel() {
    const alu = { all: "#94a3b8", front: "#a3adbb", right: "#7c8797", bottom: "#64748b" };
    return (
        <div className="m-model">
            {/* base with keyboard */}
            <Cuboid w={160} h={8} d={110} at={[0, 40, 10]} f={{ ...alu, top: { node: <KeyboardArt /> } }} />
            {/* lid, hinged at the back edge and tilted back a little */}
            <div className="m-g" style={{ transform: "translate3d(0px, 36px, -45px) rotateX(14deg)" }}>
                <Cuboid w={160} h={104} d={5} at={[0, -52, 0]} f={{
                    ...alu,
                    front: { bg: "#1e293b", children: <div className="m-screen"><ScreenArt /></div> },
                    back: { bg: "linear-gradient(135deg,#cbd5e1,#94a3b8)", children: <div className="m-lid-logo" /> },
                }} />
            </div>
        </div>
    );
}
