import { useEffect, useRef, useState } from "react";
import { WaterProbes, Esp32Board, CloudDb, DataSheets, AquaLaptop } from "./IsoObjects";
import { BeakerModel, Esp32Model, CloudModel, DatasetModel, LaptopModel } from "./Models3D";
import { Rotate3d } from "lucide-react";

// The five main parts of AquaSense, bottom of the tower to top.
// Art = drawing used in the tower; Model = true 3D model shown (and turnable) in the showcase.
const STEPS = [
    { key: "sensors", Art: WaterProbes, Model: BeakerModel,
        title: "Water & sensors", text: "Probes in the water sample measure pH, TDS, turbidity and temperature.", chips: ["pH", "TDS", "Turbidity", "Temperature"] },
    { key: "esp32", Art: Esp32Board, Model: Esp32Model,
        title: "ESP32 board", text: "Reads the probes, converts them to real units and sends each reading over Wi-Fi.", chips: ["pH 7.39", "267 ppm", "44.6 NTU", "24.4 °C"] },
    { key: "cloud", Art: CloudDb, Model: CloudModel,
        title: "Firebase cloud", text: "Stores every reading in real time, so nothing is lost and the app sees it instantly.", chips: ["water_quality/latest", "real time"] },
    { key: "dataset", Art: DataSheets, Model: DatasetModel,
        title: "Water dataset", text: "Readings build a dataset: stream it live, or upload a CSV or Excel file.", chips: ["Live sessions", "CSV", "Excel"] },
    { key: "app", Art: AquaLaptop, Model: LaptopModel,
        title: "AquaSense", text: "Checks every reading against WHO / KEBS limits, then shows, speaks and saves the result.", chips: ["Safe", "Review", "Concern"] },
];

const START_MS = 800;    // the tour starts this long after the intro finishes
const ARRIVE_MS = 950;   // time for a part to travel to the showcase before its 3D model takes over
const SHOW_MS = 6500;    // how long a part stays in the showcase
const RETURN_MS = 1000;  // time for a part to go back before the next one comes out
const REST_MS = 3000;    // pause with everything in the tower before the tour repeats
const RESUME_MS = 15000; // after the visitor clicks or turns a model, the tour carries on once they are idle this long
const MODEL_VIEW = { rx: -24, ry: -38 };

// Intro: the parts lie as flat cards in a row, then turn into 3D parts and rise into the tower.
const STACK_UNFOLD_AT = 3000; // cards stay this long after the scene comes into view
const STACK_DONE_AT = STACK_UNFOLD_AT + 1700; // starting angle of the 3D model, close to the drawing's angle

/** The showcased part as a true 3D model: turns slowly by itself, drag or swipe to turn it any way. */
function Showcase3D({ Model, reduced, onTouch }) {
    const [view, setView] = useState(MODEL_VIEW);
    const [dragging, setDragging] = useState(false);
    const drag = useRef(null);
    const held = useRef(false);

    // Slow automatic turn while nobody is holding it.
    useEffect(() => {
        if (reduced) return;
        let raf, last = performance.now();
        const tick = (t) => {
            const dt = t - last; last = t;
            if (!held.current) setView((v) => ({ ...v, ry: v.ry + dt * 0.018 }));
            raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [reduced]);

    const onPointerDown = (e) => {
        e.stopPropagation();
        try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* capture is a nicety; dragging still works */ }
        drag.current = { x: e.clientX, y: e.clientY, rx: view.rx, ry: view.ry };
        held.current = true;
        setDragging(true);
        onTouch?.();
    };
    const onPointerMove = (e) => {
        const d = drag.current;
        if (!d) return;
        setView({ ry: d.ry + (e.clientX - d.x) * 0.6, rx: Math.max(-88, Math.min(88, d.rx - (e.clientY - d.y) * 0.5)) });
    };
    const onPointerUp = () => {
        drag.current = null;
        setDragging(false);
        // let it rest a moment before it starts turning by itself again
        setTimeout(() => { if (!drag.current) held.current = false; }, 1800);
    };

    return (
        <div
            className={`m-stage ${dragging ? "dragging" : ""}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDoubleClick={() => setView(MODEL_VIEW)}
            role="img"
            aria-label="3D model. Drag to turn it."
        >
            <div className="m-rot" style={{ "--mrx": `${view.rx}deg`, "--mry": `${view.ry}deg`, transform: `rotateX(${view.rx}deg) rotateY(${view.ry}deg)` }}>
                <Model />
            </div>
        </div>
    );
}

export default function SystemStack({ startSignal = 0, reduced }) {
    const [active, setActive] = useState(null); // part in the showcase, or null
    const [shown, setShown] = useState(0);      // last part shown (keeps the card filled while it fades out)
    const [arrived, setArrived] = useState(false); // the showcased part has reached the spot (3D model on)
    const [playing, setPlaying] = useState(!reduced);
    const [started, setStarted] = useState(false);
    // intro: "stacked" (cards in a row) → "unfold" (3D parts rise into the tower) → "done"
    const [intro, setIntro] = useState(reduced ? "done" : "stacked");
    const [inView, setInView] = useState(false);
    const resumeTimer = useRef(null);
    const nextRef = useRef(0);
    const stageRef = useRef(null);
    const last = STEPS.length - 1;

    const show = (i) => { setActive(i); setArrived(false); if (i !== null) setShown(i); };

    // Wait until the scene is on screen (on phones it sits below the headline).
    useEffect(() => {
        const el = stageRef.current;
        if (!el || typeof IntersectionObserver === "undefined") { setInView(true); return; }
        const obs = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setInView(true); obs.disconnect(); } }, { threshold: 0.6 });
        obs.observe(el);
        return () => obs.disconnect();
    }, []);

    // Intro once the scene is visible.
    useEffect(() => {
        if (reduced || !inView) return;
        const ts = [
            setTimeout(() => setIntro("unfold"), STACK_UNFOLD_AT),
            setTimeout(() => setIntro("done"), STACK_DONE_AT),
        ];
        return () => ts.forEach(clearTimeout);
    }, [reduced, inView]);

    // When a part reaches the showcase, its 3D model takes over from the drawing.
    useEffect(() => {
        if (active === null) return;
        const t = setTimeout(() => setArrived(true), reduced ? 0 : ARRIVE_MS);
        return () => clearTimeout(t);
    }, [active, reduced]);

    // The tour: part comes out → shown → goes back → next part → … → rest → repeat.
    useEffect(() => {
        if (!playing || reduced || intro !== "done") return;
        let t;
        if (!started) {
            t = setTimeout(() => { setStarted(true); show(0); }, START_MS);
        } else if (active !== null) {
            t = setTimeout(() => { nextRef.current = active + 1; show(null); }, SHOW_MS);
        } else {
            const n = nextRef.current;
            t = setTimeout(() => show(n > last ? 0 : n), n > last ? REST_MS : RETURN_MS);
        }
        return () => clearTimeout(t);
    }, [active, playing, started, reduced, last, intro]);

    // "Discover how it works" restarts the tour from the first part.
    useEffect(() => {
        if (!startSignal) return;
        clearTimeout(resumeTimer.current);
        setStarted(true);
        setPlaying(true);
        show(0);
    }, [startSignal]);

    useEffect(() => () => clearTimeout(resumeTimer.current), []);

    const pauseForUser = () => {
        setPlaying(false);
        clearTimeout(resumeTimer.current);
        resumeTimer.current = setTimeout(() => setPlaying(true), RESUME_MS);
    };

    // Click a part in the tower: bring it to the showcase and hold it (click it again to send it back).
    const pick = (i) => {
        if (intro !== "done") return;
        setStarted(true);
        nextRef.current = i + 1;
        show(active === i ? null : i);
        pauseForUser();
    };

    const s = STEPS[shown];
    const Model = active !== null ? STEPS[active].Model : null;

    return (
        <div className={`tw intro-${intro} ${active !== null ? "has-active" : ""} ${arrived ? "arrived" : ""}`}>
            <div className="tw-stage" ref={stageRef}>
                {/* data line running up the tower */}
                <div className="tw-line" aria-hidden="true"><i /><i /></div>
                {/* showcase spot */}
                <div className="tw-spot" aria-hidden="true" />

                {/* intro: the parts as flat image cards lying in a row */}
                {intro !== "done" && STEPS.map((st, i) => (
                    <div key={`card-${st.key}`} className="tw-flat" style={{ "--i": i, "--n": STEPS.length }} aria-hidden="true">
                        <span className="tw-flat-img"><st.Art /></span>
                        <span className="tw-flat-txt">
                            <small>{String(i + 1).padStart(2, "0")}</small>
                            <b>{st.title}</b>
                        </span>
                    </div>
                ))}

                {STEPS.map((st, i) => (
                    <div key={st.key} className="tw-group">
                        <div className={`tw-ghost ${active === i ? "on" : ""}`} style={{ "--i": i }} aria-hidden="true" />
                        <button
                            type="button"
                            className={`tw-obj ${active === i ? "on" : ""}`}
                            style={{ "--i": i }}
                            onClick={() => pick(i)}
                            aria-label={`${st.title}: ${st.text}`}
                            aria-pressed={active === i}
                        >
                            <span className="tw-plat" />
                            <st.Art />
                        </button>
                    </div>
                ))}

                {/* the showcased part as a turnable 3D model */}
                {Model && arrived && (
                    <div className="tw-model" key={active}>
                        <Showcase3D Model={Model} reduced={reduced} onTouch={pauseForUser} />
                    </div>
                )}
            </div>

            {/* details of the part in the showcase */}
            <div className={`tw-card ${active !== null ? "show" : ""}`} aria-live="polite">
                <p className="tw-kicker">{String(shown + 1).padStart(2, "0")} / {String(STEPS.length).padStart(2, "0")}</p>
                <h3 className="text-[18px] font-semibold text-[var(--text-primary)] leading-tight">{s.title}</h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-[var(--text-secondary)]">{s.text}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">{s.chips.map((c) => <span key={c} className="tw-chip">{c}</span>)}</div>
                <p className="mt-2.5 flex items-center gap-1.5 text-[12px] text-[var(--text-muted)]"><Rotate3d size={13} /> Drag the model to see every side</p>
                {playing && !reduced && active !== null && (
                    <div className="mt-3 h-[3px] rounded-full bg-[var(--bg-tertiary)] overflow-hidden">
                        <div key={active} className="tw-progress" style={{ animationDuration: `${SHOW_MS}ms` }} />
                    </div>
                )}
            </div>
        </div>
    );
}
