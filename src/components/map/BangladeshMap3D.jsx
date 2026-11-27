import { useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Crosshair, RotateCcw } from "lucide-react";
import BD from "../../data/bd-map.json";
import "./map.css";

/* ═══════════════════════════════════════════════════════════════
   3D extruded Bangladesh map (pure SVG — no WebGL, no map tiles).

   • Country outline, division + district borders: geoBoundaries (CC BY 4.0)
   • National highways (N-roads): OpenStreetMap (ODbL)
   Both pre-processed into src/data/bd-map.json.

   Sites come from utils/locations.js → buildSites(), so whatever
   coordinates a dataset provides are validated before being drawn.
   Camera: orthographic, azimuth + tilt; "Country" or "Sites" framing.
   ═══════════════════════════════════════════════════════════════ */

const W = 960;
const H = 640;
const DEG = Math.PI / 180;
const LAT0 = 23.7;
const LON0 = 90.35;
const KX = 111.32 * Math.cos(LAT0 * DEG);
const KY = 110.57;
const toKm = ([lon, lat]) => [(lon - LON0) * KX, (lat - LAT0) * KY];

const THEMES = {
    light: {
        topA: "#eef8fb", topB: "#d6e9f4", wallTop: "#0ea5b7", wallBot: "#1e3a8a",
        edge: "#0ea5b7", glow: "#22d3ee", district: "rgba(15,23,42,0.10)", division: "rgba(37,99,235,0.45)",
        road: "#0891b2", roadGlow: "rgba(14,165,183,0.35)", ring: "rgba(14,165,183,0.22)", text: "#0f172a", muted: "#475569",
        halo: "#ffffff", card: "rgba(255,255,255,0.92)", cardBorder: "rgba(15,23,42,0.12)", dots: "rgba(15,23,42,0.06)",
        status: { safe: "#10b981", review: "#f59e0b", concern: "#ef4444" }, route: "#2563eb",
    },
    dark: {
        topA: "#2d2138", topB: "#1f1629", wallTop: "#eaa6dc", wallBot: "#2a1534",
        edge: "#eaa6dc", glow: "#f0b8e4", district: "rgba(246,238,248,0.07)", division: "rgba(154,124,242,0.55)",
        road: "#7fe0b8", roadGlow: "rgba(127,224,184,0.35)", ring: "rgba(234,166,220,0.18)", text: "#f6eef8", muted: "#cdbcd5",
        halo: "#1b1220", card: "rgba(36,24,44,0.92)", cardBorder: "rgba(255,235,250,0.14)", dots: "rgba(246,238,248,0.05)",
        status: { safe: "#7fe0b8", review: "#f4c97c", concern: "#f58fa6" }, route: "#eaa6dc",
    },
};

function useThemeMode() {
    const get = () => (document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light");
    const [mode, setMode] = useState(get);
    useEffect(() => {
        const mo = new MutationObserver(() => setMode(get()));
        mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
        return () => mo.disconnect();
    }, []);
    return mode;
}

/* Pre-project static geometry to km once */
const COUNTRY = BD.country.map((poly) => poly[0].map(toKm));
const DIV_BORDERS = BD.divisionBorders.map((l) => l.map(toKm));
const DIST_BORDERS = BD.districtBorders.map((l) => l.map(toKm));
const HIGHWAYS = BD.highways.map((l) => l.map(toKm));
const DIV_LABELS = BD.divisions.map((d) => ({ name: d.name, xy: toKm(d.label) }));

function rotator(az, tilt) {
    const ca = Math.cos(az * DEG), sa = Math.sin(az * DEG), ct = Math.cos(tilt * DEG);
    // returns un-scaled screen coords (x right, y down) and depth (bigger = farther)
    return (x, y) => {
        const xr = x * ca - y * sa;
        const yr = x * sa + y * ca;
        return [xr, -yr * ct, yr];
    };
    // z (height) is applied in pixels later: y -= zPx * st
}

function fit(points, rot, padX, padY) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    points.forEach(([x, y]) => { const [sx, sy] = rot(x, y); x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy); });
    const s = Math.min((W - padX * 2) / Math.max(1e-6, x1 - x0), (H - padY * 2) / Math.max(1e-6, y1 - y0));
    return { s, mx: (x0 + x1) / 2, my: (y0 + y1) / 2 };
}

const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

export default function BangladeshMap3D({ sites = [], height }) {
    const mode = useThemeMode();
    const T = THEMES[mode];
    const [az, setAz] = useState(-8);
    const [tilt, setTilt] = useState(48);
    const [framing, setFraming] = useState("country"); // "country" | "sites"
    const [zoomT, setZoomT] = useState(0); // 0 = country, 1 = sites (animated)
    const [hover, setHover] = useState(null);
    const drag = useRef(null);

    // animate framing changes
    useEffect(() => {
        const target = framing === "sites" ? 1 : 0;
        let raf; const start = performance.now(); const from = zoomT;
        const tick = (t) => {
            const k = Math.min(1, (t - start) / 700);
            setZoomT(lerp(from, target, ease(k)));
            if (k < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [framing]); // eslint-disable-line react-hooks/exhaustive-deps

    const pts = useMemo(() => sites.map((s) => ({ ...s, km: toKm([s.lon, s.lat]) })), [sites]);
    const rot = rotator(az, tilt);
    const st = Math.sin(tilt * DEG);

    /* Camera framing (interpolated between whole country and the site cluster) */
    const countryFit = fit(COUNTRY.flat(), rot, 50, 46);
    let sitePts = pts.map((p) => p.km);
    if (sitePts.length) {
        // at least ~16 km across so a single site still has context
        const cx = sitePts.reduce((a, p) => a + p[0], 0) / sitePts.length, cy = sitePts.reduce((a, p) => a + p[1], 0) / sitePts.length;
        sitePts = [...sitePts, [cx - 8, cy - 8], [cx + 8, cy + 8]];
    }
    const sitesFit = sitePts.length ? fit(sitePts, rot, 190, 95) : countryFit;
    const s = Math.exp(lerp(Math.log(countryFit.s), Math.log(sitesFit.s), zoomT));
    const mx = lerp(countryFit.mx, sitesFit.mx, zoomT);
    const my = lerp(countryFit.my, sitesFit.my, zoomT);
    const P = (x, y, zPx = 0) => { const [sx, sy, d] = rot(x, y); return { x: W / 2 + (sx - mx) * s, y: H / 2 + 18 + (sy - my) * s - zPx * st, d }; };

    const slab = lerp(22, 16, zoomT); // extrusion depth in px

    /* Country: walls (depth-sorted) + top face per polygon */
    const polys = COUNTRY.map((ring, i) => {
        const top = ring.map(([x, y]) => P(x, y, 0));
        const bot = ring.map(([x, y]) => P(x, y, -slab));
        const walls = [];
        for (let k = 0; k < ring.length; k++) {
            const j = (k + 1) % ring.length;
            walls.push({ d: (top[k].d + top[j].d) / 2, p: `${top[k].x.toFixed(1)},${top[k].y.toFixed(1)} ${top[j].x.toFixed(1)},${top[j].y.toFixed(1)} ${bot[j].x.toFixed(1)},${bot[j].y.toFixed(1)} ${bot[k].x.toFixed(1)},${bot[k].y.toFixed(1)}` });
        }
        walls.sort((a, b) => b.d - a.d);
        const avgD = top.reduce((a, p) => a + p.d, 0) / top.length;
        return { i, walls, top: "M" + top.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("L") + "Z", avgD, size: ring.length };
    }).sort((a, b) => b.avgD - a.avgD);

    const topPath = polys.map((p) => p.top).join(" ");
    const linePath = (lines) => lines.map((l) => "M" + l.map(([x, y]) => { const q = P(x, y); return `${q.x.toFixed(1)},${q.y.toFixed(1)}`; }).join("L")).join(" ");
    const roadsD = linePath(HIGHWAYS);
    const divD = linePath(DIV_BORDERS);
    const distD = linePath(DIST_BORDERS);

    /* Ground rings around the focus point */
    const focus = pts.length ? [pts.reduce((a, p) => a + p.km[0], 0) / pts.length, pts.reduce((a, p) => a + p.km[1], 0) / pts.length] : [0, 0];
    const ringR = lerp(260, 40, zoomT);
    const ringEllipse = (r) => {
        const c = P(focus[0], focus[1], -slab - 4);
        return { cx: c.x, cy: c.y, rx: r * s, ry: r * s * Math.cos(tilt * DEG) };
    };

    /* Sites */
    const spanKm = pts.length ? Math.max(...pts.map((p) => Math.hypot(p.km[0] - focus[0], p.km[1] - focus[1]))) * 2 : 0;
    const clustered = pts.length > 1 && spanKm * s < 90; // too close together on screen → show one cluster badge
    const sitesProj = pts.map((p) => ({ ...p, g: P(p.km[0], p.km[1], 0), col: p.flagged ? "#94a3b8" : T.status[p.status] }));
    const counts = { safe: 0, review: 0, concern: 0 };
    pts.forEach((p) => { counts[p.status]++; });

    // labels: greedy collision avoidance
    const placed = [];
    const labelOK = new Set();
    [...sitesProj].sort((a, b) => a.g.y - b.g.y).forEach((p) => {
        const w = Math.max(p.name.length * 7.2, 70) + 22, h = 34;
        const box = { x: p.g.x + 14, y: p.g.y - 58, w, h };
        if (!placed.some((b) => !(box.x + box.w < b.x || box.x > b.x + b.w || box.y + box.h < b.y || box.y > b.y + b.h))) {
            placed.push(box); labelOK.add(p.id);
        }
    });

    const onDown = (e) => { drag.current = { x: e.clientX, y: e.clientY, az, tilt }; e.currentTarget.setPointerCapture?.(e.pointerId); };
    const onMove = (e) => {
        if (!drag.current) return;
        setAz(drag.current.az + (e.clientX - drag.current.x) * 0.3);
        setTilt(Math.max(0, Math.min(68, drag.current.tilt + (e.clientY - drag.current.y) * 0.2)));
    };
    const onUp = () => { drag.current = null; };

    const hov = hover ? sitesProj.find((p) => p.id === hover) : null;
    const route = sitesProj.length > 1 ? "M" + sitesProj.map((p) => `${p.g.x.toFixed(1)},${p.g.y.toFixed(1)}`).join("L") : null;
    const cluster = clustered ? P(focus[0], focus[1], 0) : null;

    return (
        <div className="bd3d" style={height ? { "--bd3d-h": `${height}px` } : undefined}>
            <svg viewBox={`0 0 ${W} ${H}`} className="bd3d-svg" preserveAspectRatio="xMidYMid meet"
                onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}
                role="img" aria-label={`3D map of Bangladesh with ${sites.length} sampling sites`}>
                <defs>
                    <linearGradient id="bdTop" x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0%" stopColor={T.topA} />
                        <stop offset="100%" stopColor={T.topB} />
                    </linearGradient>
                    <linearGradient id="bdWall" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={T.wallTop} stopOpacity={mode === "dark" ? 0.85 : 0.75} />
                        <stop offset="100%" stopColor={T.wallBot} stopOpacity={mode === "dark" ? 0.25 : 0.35} />
                    </linearGradient>
                    <pattern id="bdDots" width="7" height="7" patternUnits="userSpaceOnUse">
                        <circle cx="1" cy="1" r="0.8" fill={T.dots} />
                    </pattern>
                    <radialGradient id="bdSheen" cx="35%" cy="25%" r="80%">
                        <stop offset="0%" stopColor="#ffffff" stopOpacity={mode === "dark" ? 0.07 : 0.55} />
                        <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
                    </radialGradient>
                    <filter id="bdGlow" x="-10%" y="-10%" width="120%" height="120%">
                        <feGaussianBlur stdDeviation="5" result="b" />
                        <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
                    </filter>
                    <filter id="bdSoft" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="2.2" /></filter>
                    <filter id="bdShadow" x="-20%" y="-20%" width="140%" height="160%">
                        <feGaussianBlur stdDeviation="18" />
                    </filter>
                    <clipPath id="bdClip"><path d={topPath} /></clipPath>
                </defs>

                {/* Ground: rings + soft shadow */}
                {[1, 1.45, 1.9].map((k, i) => { const e = ringEllipse(ringR * k); return <ellipse key={i} {...e} fill="none" stroke={T.ring} strokeWidth={i === 0 ? 1.5 : 1} strokeDasharray={i === 2 ? "3 6" : undefined} />; })}
                <path d={topPath} transform={`translate(0 ${slab + 18})`} fill="#000" opacity={mode === "dark" ? 0.55 : 0.16} filter="url(#bdShadow)" />

                {/* Extruded walls + top faces */}
                {polys.map((p) => (
                    <g key={p.i}>
                        {p.walls.map((w, k) => <polygon key={k} points={w.p} fill="url(#bdWall)" stroke="url(#bdWall)" strokeWidth="0.8" />)}
                    </g>
                ))}
                <path d={topPath} fill="url(#bdTop)" />
                <path d={topPath} fill="url(#bdDots)" />
                <path d={topPath} fill="url(#bdSheen)" />

                {/* Inside the country only */}
                <g clipPath="url(#bdClip)">
                    <path d={distD} fill="none" stroke={T.district} strokeWidth="0.8" />
                    <path d={divD} fill="none" stroke={T.division} strokeWidth="1.3" strokeDasharray="5 4" />
                    <path d={roadsD} fill="none" stroke={T.roadGlow} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" filter="url(#bdSoft)" />
                    <path d={roadsD} fill="none" stroke={T.road} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                    <path d={roadsD} fill="none" stroke="#ffffff" strokeOpacity={mode === "dark" ? 0.55 : 0.8} strokeWidth="0.9" strokeDasharray="2 14" className="bd3d-traffic" />
                </g>

                {/* Glowing rim */}
                <path d={topPath} fill="none" stroke={T.glow} strokeWidth="2.4" opacity="0.65" filter="url(#bdGlow)" />
                <path d={topPath} fill="none" stroke={T.edge} strokeWidth="1.2" />

                {/* Division labels (country view) */}
                {zoomT < 0.5 && DIV_LABELS.map((d) => {
                    const q = P(d.xy[0], d.xy[1]);
                    return <text key={d.name} x={q.x} y={q.y} textAnchor="middle" className="bd3d-div" fill={T.muted} stroke={T.halo} opacity={1 - zoomT * 2}>{d.name.toUpperCase()}</text>;
                })}

                {/* Sampling route */}
                {route && !clustered && (
                    <g>
                        <path d={route} fill="none" stroke={T.route} strokeOpacity="0.25" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
                        <path d={route} fill="none" stroke={T.route} strokeWidth="2.2" strokeDasharray="7 6" strokeLinecap="round" className="m-route" />
                    </g>
                )}

                {/* Cluster badge (country view) */}
                {clustered && (
                    <g className="bd3d-cluster" onClick={() => setFraming("sites")} style={{ cursor: "pointer" }}>
                        {[0, 0.8, 1.6].map((dl) => <ellipse key={dl} cx={cluster.x} cy={cluster.y} rx="26" ry={26 * Math.cos(tilt * DEG)} fill="none" stroke={T.route} strokeWidth="2" className="bd3d-pulse" style={{ animationDelay: `${dl}s` }} />)}
                        <line x1={cluster.x} y1={cluster.y} x2={cluster.x} y2={cluster.y - 46} stroke={T.route} strokeWidth="2" />
                        <circle cx={cluster.x} cy={cluster.y - 52} r="15" fill={T.route} filter="url(#bdGlow)" />
                        <text x={cluster.x} y={cluster.y - 47.5} textAnchor="middle" className="bd3d-count" fill="#fff">{pts.length}</text>
                        <g transform={`translate(${cluster.x + 22}, ${cluster.y - 78})`}>
                            <rect width="168" height="50" rx="10" fill={T.card} stroke={T.cardBorder} />
                            <text x="12" y="20" className="bd3d-card-title" fill={T.text}>{pts.length} sampling sites</text>
                            <text x="12" y="38" className="bd3d-card-sub" fill={T.muted}>
                                <tspan fill={T.status.safe}>● {counts.safe}</tspan>  <tspan fill={T.status.review}>● {counts.review}</tspan>  <tspan fill={T.status.concern}>● {counts.concern}</tspan>  · click to zoom
                            </text>
                        </g>
                    </g>
                )}

                {/* Site markers */}
                {!clustered && sitesProj.sort((a, b) => b.g.d - a.g.d).map((p, i) => {
                    const ry = 9 * Math.cos(tilt * DEG);
                    const bx = p.g.x, by = p.g.y - 34;
                    return (
                        <g key={p.id} onMouseEnter={() => setHover(p.id)} onMouseLeave={() => setHover(null)} style={{ cursor: "pointer" }}>
                            <ellipse cx={p.g.x} cy={p.g.y} rx="16" ry={16 * Math.cos(tilt * DEG)} fill="none" stroke={p.col} strokeWidth="1.6" className="bd3d-pulse" style={{ animationDelay: `${i * 0.3}s` }} />
                            <ellipse cx={p.g.x} cy={p.g.y} rx="9" ry={ry} fill={p.col} opacity="0.45" />
                            <line x1={p.g.x} y1={p.g.y} x2={bx} y2={by + 12} stroke={p.col} strokeWidth="2" />
                            <circle cx={bx} cy={by} r="12.5" fill={p.col} stroke={T.halo} strokeWidth="2" filter={p.status === "concern" ? "url(#bdGlow)" : undefined} />
                            {/* droplet glyph */}
                            <path d={`M${bx},${by - 6.5} C${bx + 4.5},${by - 1} ${bx + 5},${by + 2} ${bx + 5},${by + 3} A5,5 0 0 1 ${bx - 5},${by + 3} C${bx - 5},${by + 2} ${bx - 4.5},${by - 1} ${bx},${by - 6.5}Z`} fill="#fff" />
                            {(labelOK.has(p.id) || hover === p.id) && (
                                <g transform={`translate(${bx + 16}, ${by - 22})`}>
                                    <rect width={Math.max(p.name.length * 7.2, 70) + 18} height="34" rx="8" fill={T.card} stroke={T.cardBorder} />
                                    <rect width="3" height="34" rx="1.5" fill={p.col} />
                                    <text x="11" y="15" className="bd3d-card-title" fill={T.text}>{p.name}</text>
                                    <text x="11" y="28" className="bd3d-card-sub" fill={T.muted}>{Math.round(p.compliance)}% safe · {p.samples} samples</text>
                                </g>
                            )}
                        </g>
                    );
                })}
            </svg>

            {/* Controls */}
            <div className="bd3d-controls">
                <button type="button" className={framing === "country" ? "active" : ""} onClick={() => setFraming("country")}><Maximize2 size={14} />Bangladesh</button>
                <button type="button" className={framing === "sites" ? "active" : ""} onClick={() => setFraming("sites")} disabled={!pts.length}><Crosshair size={14} />Sites</button>
                <button type="button" onClick={() => { setAz(-8); setTilt(48); }} title="Reset view" aria-label="Reset view"><RotateCcw size={14} /></button>
            </div>

            {/* Legend */}
            <div className="bd3d-legend">
                <span><i style={{ background: T.status.safe }} />Mostly safe</span>
                <span><i style={{ background: T.status.review }} />Needs review</span>
                <span><i style={{ background: T.status.concern }} />Concern</span>
                <span><b style={{ background: T.road }} />National highway</span>
                <span><b className="dash" style={{ borderColor: T.division }} />Division border</span>
            </div>
            <p className="bd3d-attr">{BD.attribution}</p>

            {hov && (
                <div className="m-map-tip" style={{ left: `${(hov.g.x / W) * 100}%`, top: `${((hov.g.y - 34) / H) * 100}%` }}>
                    <p className="m-tip-title">{hov.name}</p>
                    <p className="m-tip-sub">{hov.lat.toFixed(4)}°N, {hov.lon.toFixed(4)}°E</p>
                    <div className="m-tip-grid">
                        <span>Readings</span><b>{hov.readings.toLocaleString()}</b>
                        <span>Samples</span><b>{hov.samples}</b>
                        <span>Compliance</span><b>{hov.compliance.toFixed(1)}%</b>
                        <span>Avg pH</span><b>{hov.avg.pH.toFixed(2)}</b>
                        <span>Avg TDS</span><b>{Math.round(hov.avg.TDS)} ppm</b>
                        <span>Avg turbidity</span><b>{hov.avg.Turb.toFixed(2)} NTU</b>
                    </div>
                    {hov.flagged && <p className="m-tip-warn">Far from other sites — verify coordinates</p>}
                </div>
            )}
        </div>
    );
}
