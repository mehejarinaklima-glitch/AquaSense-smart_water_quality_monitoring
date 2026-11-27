import { useState, useEffect } from "react";
import Sidebar from "./components/Sidebar";
import Topbar from "./components/Topbar";
import DashboardPage from "./components/DashboardPage";
import UploadPage from "./components/UploadPage";
import FileManagerPage from "./components/FileManagerPage";
import LiveMonitoringPage from "./components/LiveMonitoringPage";
import LandingPage from "./components/LandingPage";
import WelcomePage from "./components/WelcomePage";
import FloatingVoiceAssistant from "./components/FloatingVoiceAssistant";
import { getFileResults } from "./api";

const PAGES = {
    home: { title: "Overview", description: "Start here — upload data, connect a sensor or reopen a past analysis." },
    upload: { title: "Upload data", description: "Analyse a CSV or Excel file against WHO / KEBS drinking-water limits." },
    dashboard: { title: "Analysis", description: "Compliance results, parameter breakdowns and sample-level detail." },
    files: { title: "Files", description: "Uploaded datasets and recorded USB sessions." },
    live: { title: "Live monitor", description: "Stream readings from Firebase or a USB sensor and record them to a CSV session." },
};

function readTheme() {
    try {
        const saved = localStorage.getItem("aquasense-theme");
        if (saved === "light" || saved === "dark") return saved;
    } catch { /* storage unavailable */ }
    return "light";
}

export default function App() {
    const [page, setPage] = useState("welcome"); // the app opens on the welcome (home) page
    const [activeData, setActiveData] = useState(null);
    const [activeFileName, setActiveFileName] = useState("");
    const [loadingData, setLoadingData] = useState(false);
    const [navOpen, setNavOpen] = useState(false);
    const [theme, setTheme] = useState(readTheme);

    useEffect(() => {
        document.documentElement.setAttribute("data-theme", theme);
        try { localStorage.setItem("aquasense-theme", theme); } catch { /* ignore */ }
    }, [theme]);

    const toggleTheme = () => setTheme((prev) => (prev === "dark" ? "light" : "dark"));

    const go = (next) => {
        setPage(next);
        setNavOpen(false);
        document.getElementById("app-main")?.scrollTo({ top: 0 });
    };

    const handleUploadComplete = (data, fileName, { runModel = false } = {}) => {
        setActiveData(runModel ? { ...data, autoRunModel: true } : data);
        setActiveFileName(fileName);
        go("dashboard");
    };

    const handleViewFile = async (id, name) => {
        setLoadingData(true);
        go("dashboard");
        setActiveFileName(name || id);
        try {
            const data = await getFileResults(id);
            setActiveData(data);
        } catch (err) {
            console.error("Failed to load file data:", err);
            setActiveData(null);
        } finally {
            setLoadingData(false);
        }
    };

    const renderPage = () => {
        switch (page) {
            case "dashboard":
                if (loadingData) {
                    return (
                        <div className="space-y-4" aria-busy="true" aria-label="Loading analysis">
                            <div className="skeleton h-24" />
                            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                                {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-24" />)}
                            </div>
                            <div className="grid lg:grid-cols-2 gap-4">
                                <div className="skeleton h-72" />
                                <div className="skeleton h-72" />
                            </div>
                        </div>
                    );
                }
                return (
                    <DashboardPage
                        key={activeData?.fileId || activeData?.metadata?.id || activeFileName || "empty"}
                        data={activeData}
                        fileName={activeFileName}
                        setPage={go}
                    />
                );
            case "upload":
                return <UploadPage onUploadComplete={handleUploadComplete} />;
            case "files":
                return <FileManagerPage onSelectFile={handleViewFile} setPage={go} />;
            case "live":
                return <LiveMonitoringPage onViewSession={(id) => handleViewFile(id, "Live session")} />;
            case "home":
            default:
                return <LandingPage setPage={go} activeFileName={activeData ? activeFileName : ""} />;
        }
    };

    if (page === "welcome") {
        return <WelcomePage setPage={go} theme={theme} toggleTheme={toggleTheme} activeFileName={activeData ? activeFileName : ""} />;
    }

    return (
        <div className="flex w-full h-[100svh] overflow-hidden app-canvas">
            <Sidebar page={page} setPage={go} open={navOpen} onClose={() => setNavOpen(false)} hasData={!!activeData} />

            <div className="flex flex-col flex-1 min-w-0">
                <Topbar
                    page={page}
                    meta={PAGES[page] || PAGES.home}
                    theme={theme}
                    toggleTheme={toggleTheme}
                    onMenu={() => setNavOpen(true)}
                    activeFileName={activeData ? activeFileName : ""}
                    setPage={go}
                />
                <main id="app-main" className="flex-1 overflow-y-auto">
                    <div className="max-w-[1280px] mx-auto w-full px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
                        {renderPage()}
                    </div>
                </main>
            </div>

            {page !== "home" && (
                <FloatingVoiceAssistant
                    activeData={activeData}
                    activeFileName={activeFileName}
                    onOpenDashboard={() => go("dashboard")}
                    liveMode={page === "live"}
                />
            )}
        </div>
    );
}
