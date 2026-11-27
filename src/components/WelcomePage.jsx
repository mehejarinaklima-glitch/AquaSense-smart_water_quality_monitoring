import { useEffect, useRef, useState } from "react";
import {
    ArrowRight, ArrowDown, Radio, Upload, Volume2, BarChart3,
    FlaskConical, Waves, Gauge, Thermometer, FolderOpen, Sun, Moon,
} from "lucide-react";
import "./welcome.css";
import SystemStack from "./SystemStack";
import AquaLogo from "./AquaLogo";

const SECTIONS = [
    { id: "lp-hero", label: "Home" },
    { id: "lp-features", label: "Features" },
    { id: "lp-standards", label: "Standards" },
    { id: "lp-start", label: "Get started" },
];

const FEATURES = [
    { icon: Radio, title: "Live monitoring", text: "Readings stream from your ESP32 through Firebase or a USB cable. Recording starts only when your device is really sending." },
    { icon: Upload, title: "Instant analysis", text: "Drop in a CSV or Excel file. Every reading is checked in seconds and each sample gets a clear verdict." },
    { icon: BarChart3, title: "Professional charts", text: "Limit bands, control charts that catch sensor spikes, compliance breakdowns and a timeline of every event." },
    { icon: Volume2, title: "Voice briefs", text: "A spoken summary in English or Bangla when readings settle, when you stop, or whenever you ask." },
];

const LIMITS = [
    { icon: FlaskConical, label: "pH", value: "6.5 – 8.5", note: "Acidity and alkalinity. Outside this range water tastes off and can corrode pipes." },
    { icon: Gauge, label: "Total dissolved solids", value: "≤ 1000 ppm", note: "Dissolved minerals and salts. High levels affect taste and can signal contamination." },
    { icon: Waves, label: "Turbidity", value: "≤ 5 NTU", note: "Cloudiness from particles, which can shelter bacteria and block disinfection." },
    { icon: Thermometer, label: "Temperature", value: "Tracked", note: "Recorded with every reading to explain changes and keep the data in context." },
];

function useReducedMotion() {
    const [reduced, setReduced] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    useEffect(() => {
        const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
        if (!mq) return;
        const on = () => setReduced(mq.matches);
        mq.addEventListener?.("change", on);
        return () => mq.removeEventListener?.("change", on);
    }, []);
    return reduced;
}

export default function WelcomePage({ setPage, activeFileName, theme, toggleTheme }) {
    const scrollRef = useRef(null);
    const heroRef = useRef(null);
    const [active, setActive] = useState("lp-hero");
    const [scrolled, setScrolled] = useState(false);
    const reduced = useReducedMotion();
    const [tourSignal, setTourSignal] = useState(0); // bumping it restarts the 3D tour from part 1

    // Active section for the side dots + reveal-on-scroll.
    useEffect(() => {
        const root = scrollRef.current;
        if (!root) return;
        const sectionObs = new IntersectionObserver((entries) => {
            for (const e of entries) if (e.isIntersecting) setActive(e.target.id);
        }, { root, rootMargin: "-45% 0px -50% 0px" });
        SECTIONS.forEach(({ id }) => { const el = document.getElementById(id); if (el) sectionObs.observe(el); });
        const revealObs = new IntersectionObserver((entries) => {
            for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); revealObs.unobserve(e.target); }
        }, { root, threshold: 0.15 });
        root.querySelectorAll(".lp-reveal").forEach((el) => revealObs.observe(el));
        const onScroll = () => setScrolled(root.scrollTop > 12);
        root.addEventListener("scroll", onScroll, { passive: true });
        return () => { sectionObs.disconnect(); revealObs.disconnect(); root.removeEventListener("scroll", onScroll); };
    }, []);

    const go = (id) => document.getElementById(id)?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });

    // "How it works": open the stack, restart the walkthrough at step 1 and bring it into view.
    const showHow = () => {
        setTourSignal((n) => n + 1);
        document.getElementById("lp-map")?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
    };

    return (
        <div ref={scrollRef} className="lp" id="welcome-scroll">
            {/* Navigation */}
            <header className={`lp-nav ${scrolled ? "scrolled" : ""}`}>
                <div className="max-w-[1240px] mx-auto h-[72px] px-5 sm:px-8 flex items-center gap-4">
                    <button type="button" onClick={() => go("lp-hero")} className="flex items-center gap-2.5" aria-label="AquaSense home">
                        <AquaLogo size={34} wordmark textClassName="lp-display text-[17px] font-semibold tracking-tight" />
                    </button>
                    <nav className="hidden md:flex flex-1 justify-center items-center gap-1" aria-label="Sections">
                        {SECTIONS.slice(0, 2).map((s) => (
                            <button key={s.id} type="button" onClick={() => go(s.id)} className={`lp-navlink ${active === s.id ? "active" : ""}`}>{s.label}</button>
                        ))}
                        <button type="button" onClick={showHow} className="lp-navlink">How it works</button>
                        <button type="button" onClick={() => go("lp-standards")} className={`lp-navlink ${active === "lp-standards" ? "active" : ""}`}>Standards</button>
                    </nav>
                    <div className="flex-1 md:hidden" />
                    <button type="button" onClick={toggleTheme} className="icon-btn bordered" aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"} title={theme === "dark" ? "Light mode" : "Dark mode"}>
                        {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
                    </button>
                    <button type="button" onClick={() => setPage("home")} className="lp-pill">
                        <span className="hidden sm:inline">Open dashboard</span><span className="sm:hidden">Open app</span>
                        <ArrowRight size={15} />
                    </button>
                </div>
            </header>

            {/* Side dots */}
            <nav className="lp-dots" aria-label="Page sections">
                {SECTIONS.map((s) => (
                    <button key={s.id} type="button" onClick={() => go(s.id)} className={active === s.id ? "active" : ""} aria-label={s.label} aria-current={active === s.id ? "true" : undefined} title={s.label}>
                        <span />
                    </button>
                ))}
            </nav>

            {/* Hero */}
            <section id="lp-hero" ref={heroRef} className="lp-hero" aria-labelledby="lp-title">
                <div className="max-w-[1240px] w-full mx-auto px-5 sm:px-8 grid grid-cols-1 lg:grid-cols-[0.9fr_1.1fr] items-center gap-10 lg:gap-12 pt-10 lg:pt-6 pb-20">
                    <div className="lp-hero-in relative z-10">
                        <p className="lp-eyebrow">Smart water-quality monitoring</p>
                        <h1 id="lp-title" className="lp-title mt-5">
                            What is<br /><span className="accent">AquaSense?</span>
                        </h1>
                        <p className="lp-lead mt-6 max-w-[520px]">
                            A water monitor that reads your own sensors live and checks every reading against WHO and KEBS
                            drinking-water limits. It tells you whether the water is safe, in clear charts and out loud.
                        </p>
                        <div className="mt-9 flex flex-wrap items-center gap-3">
                            <button type="button" onClick={showHow} className="lp-btn lp-btn-primary">
                                <span className="lp-btn-icon"><ArrowDown size={15} /></span>
                                Discover how it works
                            </button>
                            <button type="button" onClick={() => setPage("live")} className="lp-btn lp-btn-ghost">
                                <Radio size={16} /> Start live monitoring
                            </button>
                        </div>
                        {activeFileName && (
                            <button type="button" onClick={() => setPage("dashboard")} className="mt-6 inline-flex items-center gap-2 text-[13.5px] font-medium text-[var(--primary)] hover:underline">
                                Continue with “{activeFileName}” <ArrowRight size={14} />
                            </button>
                        )}
                    </div>

                    <div id="lp-map" className="lp-hero-in min-w-0">
                        <SystemStack startSignal={tourSignal} reduced={reduced} />
                    </div>
                </div>
            </section>

            {/* Features */}
            <section id="lp-features" className="lp-section" aria-labelledby="lp-features-title">
                <div className="max-w-[1240px] mx-auto px-5 sm:px-8">
                    <div className="max-w-[720px] lp-reveal">
                        <p className="lp-eyebrow">What it does</p>
                        <h2 id="lp-features-title" className="lp-h2 mt-4">Everything you need to trust your water.</h2>
                        <p className="lp-lead mt-5">From a single test to a full day of sensor data, AquaSense turns raw numbers into one clear answer.</p>
                    </div>
                    <div className="mt-14 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                        {FEATURES.map(({ icon: Icon, title, text }, i) => (
                            <article key={title} className="lp-card p-6 lp-reveal" style={{ transitionDelay: `${i * 90}ms` }}>
                                <span className="lp-icon"><Icon size={20} /></span>
                                <h3 className="mt-6 text-[18px] font-semibold">{title}</h3>
                                <p className="mt-2.5 text-[14px] leading-relaxed text-[var(--text-secondary)]">{text}</p>
                            </article>
                        ))}
                    </div>
                </div>
            </section>

            {/* Standards */}
            <section id="lp-standards" className="lp-section" aria-labelledby="lp-standards-title">
                <div className="max-w-[1240px] mx-auto px-5 sm:px-8">
                    <div className="max-w-[720px] lp-reveal">
                        <p className="lp-eyebrow">Standards</p>
                        <h2 id="lp-standards-title" className="lp-h2 mt-4">Measured against the limits that matter.</h2>
                        <p className="lp-lead mt-5">Every reading is screened against WHO and Kenya Bureau of Standards drinking-water guidance. Values close to a limit are flagged for review.</p>
                    </div>
                    <div className="mt-14 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-10">
                        {LIMITS.map(({ icon: Icon, label, value, note }, i) => (
                            <div key={label} className="lp-limit lp-reveal" style={{ transitionDelay: `${i * 90}ms` }}>
                                <p className="flex items-center gap-2 text-[13.5px] text-[var(--text-secondary)]"><Icon size={16} className="text-[var(--primary)]" />{label}</p>
                                <b className="block mt-4">{value}</b>
                                <p className="mt-3 text-[13.5px] leading-relaxed text-[var(--text-muted)]">{note}</p>
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            {/* Get started */}
            <section id="lp-start" className="lp-section pb-16" aria-labelledby="lp-start-title">
                <div className="max-w-[1240px] mx-auto px-5 sm:px-8">
                    <div className="lp-card lp-cta lp-reveal relative overflow-hidden p-8 sm:p-14 text-center">
                        <h2 id="lp-start-title" className="lp-h2">Ready to check your water?</h2>
                        <p className="lp-lead mt-4 max-w-[560px] mx-auto">Connect your device for live readings, analyse a file, or review the sessions you’ve already saved.</p>
                        <div className="mt-9 flex flex-wrap justify-center gap-3">
                            <button type="button" onClick={() => setPage("live")} className="lp-btn lp-btn-primary">
                                <span className="lp-btn-icon"><Radio size={15} /></span> Start live monitoring
                            </button>
                            <button type="button" onClick={() => setPage("upload")} className="lp-btn lp-btn-ghost"><Upload size={16} /> Analyse a file</button>
                            <button type="button" onClick={() => setPage("files")} className="lp-btn lp-btn-ghost"><FolderOpen size={16} /> Saved files</button>
                        </div>
                    </div>
                </div>
            </section>

            <footer className="border-t border-[var(--border-card)]">
                <div className="max-w-[1240px] mx-auto px-5 sm:px-8 py-8 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[12.5px] text-[var(--text-muted)]">
                    <span className="flex items-center gap-2.5"><AquaLogo size={26} />AquaSense · Water quality analytics</span>
                    <p>A screening tool. Confirm unsafe results with an accredited laboratory.</p>
                </div>
            </footer>
        </div>
    );
}
