import { useState, useEffect } from "react";
import {
    Volume2,
    Play,
    Pause,
    Square,
    ChevronDown,
    ChevronUp,
    Sparkles,
    X,
} from "lucide-react";
import { speechVoice } from "../utils/speechVoice";
import {
    askWaterQualityVoiceAssistant,
    generateAiAudioWav,
    getSelectedAiVoice,
    getVoiceLanguage,
} from "../utils/geminiVoiceSummary";

const FLOAT_TEXT = {
    en: {
        ready: "Ready",
        speaking: "Speaking…",
        paused: "Paused",
        noFile: "No file selected",
        active: "Active",
        openPlayer: "Open full player",
        askHeading: "Quick questions",
        analyzing: "Analyzing the data…",
        failed: "Sorry, the question could not be answered. Please try again.",
        questions: [
            { q: "Is the water safe to drink?", label: "💧 Is it safe to drink?" },
            { q: "Which readings are outside safe limits?", label: "⚠️ Readings out of limit" },
        ],
    },
    bn: {
        ready: "প্রস্তুত",
        speaking: "বলছে…",
        paused: "বিরতি",
        noFile: "কোনো ফাইল নির্বাচন করা হয়নি",
        active: "সক্রিয়",
        openPlayer: "পূর্ণ প্লেয়ার খুলুন",
        askHeading: "দ্রুত প্রশ্ন",
        analyzing: "তথ্য বিশ্লেষণ করা হচ্ছে…",
        failed: "দুঃখিত, প্রশ্নের উত্তর দেওয়া যায়নি। আবার চেষ্টা করুন।",
        questions: [
            { q: "এই পানি কি পান করার জন্য নিরাপদ?", label: "💧 পানি কি নিরাপদ?" },
            { q: "কোন মানগুলো নিরাপদ সীমার বাইরে?", label: "⚠️ সীমার বাইরের মান" },
        ],
    },
};

export default function FloatingVoiceAssistant({ activeData, activeFileName, onOpenDashboard, liveMode = false }) {
    const [isExpanded, setIsExpanded] = useState(false);
    const [isPlaying, setIsPlaying] = useState(false);
    const [status, setStatus] = useState("ready"); // 'ready' | 'speaking' | 'paused'
    const [language, setLanguage] = useState(() => getVoiceLanguage());
    const [answer, setAnswer] = useState("");
    const [isThinking, setIsThinking] = useState(false);

    useEffect(() => {
        const interval = setInterval(() => {
            const speaking = speechVoice.isSpeaking();
            setIsPlaying(speaking);
            setStatus(speaking ? "speaking" : speechVoice.isPaused() ? "paused" : "ready");
        }, 300);

        return () => clearInterval(interval);
    }, []);

    // Follow the language chosen in the main voice assistant
    useEffect(() => {
        const onLangChange = (e) => {
            setLanguage(e.detail === "bn" ? "bn" : "en");
            setAnswer("");
        };
        window.addEventListener("aquasense:voice-lang", onLangChange);
        return () => window.removeEventListener("aquasense:voice-lang", onLangChange);
    }, []);

    // On the Live monitor the assistant speaks a brief of the readings coming in.
    useEffect(() => {
        if (!liveMode) return;
        const onText = (e) => setAnswer(e.detail || "");
        window.addEventListener("aquasense:live-brief-text", onText);
        return () => window.removeEventListener("aquasense:live-brief-text", onText);
    }, [liveMode]);

    const requestLiveBrief = () => window.dispatchEvent(new CustomEvent("aquasense:live-brief"));

    const t = FLOAT_TEXT[language] || FLOAT_TEXT.en;

    const handlePlayPause = () => {
        if (speechVoice.isSpeaking()) {
            speechVoice.pause();
            setIsPlaying(false);
        } else if (speechVoice.isPaused()) {
            speechVoice.resume();
            setIsPlaying(true);
        } else if (liveMode) {
            requestLiveBrief();
        } else if (activeData) {
            // Ask the summary player to start. If the dashboard isn't open yet, the flag
            // makes it start as soon as it loads.
            try { sessionStorage.setItem("aquasense_play_on_open", "1"); } catch { /* ignore */ }
            window.dispatchEvent(new CustomEvent("aquasense:play-summary"));
            if (onOpenDashboard) onOpenDashboard();
        }
    };

    const handleStop = () => {
        speechVoice.stop();
        setIsPlaying(false);
        setStatus("ready");
    };

    const handleQuickAsk = async (qText) => {
        if (!activeData || isThinking) return;

        setIsThinking(true);
        speechVoice.stop();
        setAnswer(t.analyzing);

        try {
            const voiceAns = await askWaterQualityVoiceAssistant(qText, activeData, activeFileName, language);
            setAnswer(voiceAns);
            setIsThinking(false);

            const voice = getSelectedAiVoice();
            let rate = 1;
            try { rate = parseFloat(localStorage.getItem("aquasense_voice_rate")) || 1; } catch { /* ignore */ }
            const wavUrl = await generateAiAudioWav(voiceAns, voice, language);
            const speakWithBrowser = () => speechVoice.speak(voiceAns, { rate, lang: language });
            if (wavUrl) {
                speechVoice.playNeuralAudio(wavUrl, { rate, onError: speakWithBrowser });
            } else {
                speakWithBrowser();
            }
        } catch (err) {
            console.error("Floating assistant ask failed:", err);
            setAnswer(t.failed);
            setIsThinking(false);
        }
    };

    return (
        <div className="fixed bottom-6 right-6 z-50 flex flex-col items-end">
            {/* Expanded Mini Voice Dock */}
            {isExpanded && (
                <div className="mb-3 w-80 sm:w-96 p-4 rounded-2xl glass-card-static border border-[var(--border-card)] shadow-2xl animate-fade-in-up bg-[var(--bg-secondary)] relative">
                    <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
                        <div className="flex items-center gap-2">
                            <div className="w-8 h-8 rounded-xl bg-[rgba(var(--primary-rgb),0.15)] flex items-center justify-center">
                                <Sparkles size={16} className="text-[var(--accent-cyan)]" />
                            </div>
                            <div>
                                <h4 className="text-[13px] font-bold text-[var(--text-primary)]">
                                    AquaSense Voice Assistant
                                </h4>
                                <p className="text-[11px] text-[var(--text-secondary)]">
                                    {liveMode ? (language === "bn" ? "লাইভ মনিটর" : "Live monitor") : activeFileName ? `${t.active}: ${activeFileName}` : t.noFile}
                                </p>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={() => setIsExpanded(false)}
                            aria-label="Close voice assistant"
                            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] p-1 rounded-lg"
                        >
                            <X size={16} />
                        </button>
                    </div>

                    {/* Quick playback strip */}
                    <div className="mt-3 flex items-center justify-between p-2 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)]">
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={handlePlayPause}
                                disabled={!activeData && !liveMode && status === "ready"}
                                className="w-8 h-8 rounded-lg btn-primary flex items-center justify-center shadow-sm disabled:opacity-40"
                                title={isPlaying ? "Pause" : status === "paused" ? "Resume" : liveMode ? "Brief me on the live readings" : activeData ? "Play summary" : "Open a dataset first"}
                                aria-label={isPlaying ? "Pause" : status === "paused" ? "Resume" : "Play summary"}
                            >
                                {isPlaying ? <Pause size={14} /> : <Play size={14} />}
                            </button>
                            {(isPlaying || status === "paused") && (
                                <button
                                    type="button"
                                    onClick={handleStop}
                                    aria-label="Stop"
                                    className="w-8 h-8 rounded-lg bg-[rgba(239,68,68,0.15)] text-[var(--accent-rose)] flex items-center justify-center border border-[var(--border-subtle)]"
                                    title="Stop"
                                >
                                    <Square size={13} />
                                </button>
                            )}
                            <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                                {t[status]}
                            </span>
                        </div>
                        {onOpenDashboard && !liveMode && (
                            <button
                                type="button"
                                onClick={() => {
                                    onOpenDashboard();
                                    setIsExpanded(false);
                                }}
                                className="text-[11px] text-[var(--accent-cyan)] hover:underline font-medium"
                            >
                                {t.openPlayer}
                            </button>
                        )}
                    </div>

                    {/* Quick Ask Chips */}
                    {activeData && !liveMode && (
                        <div className="mt-3">
                            <span className="text-[10px] text-[var(--text-muted)] uppercase tracking-wider font-semibold block mb-1.5">
                                {t.askHeading}
                            </span>
                            <div className="grid grid-cols-2 gap-1.5">
                                {t.questions.map((item) => (
                                    <button
                                        key={item.q}
                                        type="button"
                                        onClick={() => handleQuickAsk(item.q)}
                                        disabled={isThinking}
                                        className="p-2 text-left rounded-xl bg-[rgba(var(--fg-rgb),0.04)] hover:bg-[rgba(var(--primary-rgb),0.1)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-cyan)] border border-[var(--border-subtle)] transition-all truncate disabled:opacity-50"
                                    >
                                        {item.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Answer Bubble */}
                    {answer && (
                        <div className="mt-3 p-2.5 rounded-xl bg-[rgba(var(--primary-rgb),0.08)] border border-[rgba(var(--primary-rgb),0.2)] text-[11.5px] text-[var(--text-primary)] leading-relaxed">
                            {answer}
                        </div>
                    )}
                </div>
            )}

            {/* Floating Orb Pill Button */}
            <button
                type="button"
                onClick={() => {
                    // On the Live monitor, opening the assistant speaks a brief straight away.
                    if (liveMode && !isExpanded && !speechVoice.isSpeaking()) requestLiveBrief();
                    setIsExpanded(!isExpanded);
                }}
                className={`group h-12 px-4 rounded-full flex items-center gap-2.5 shadow-[0_4px_24px_rgba(0,0,0,0.5)] border transition-all duration-300 ${
                    isPlaying
                        ? "bg-[var(--primary)] text-white border-[rgba(var(--primary-rgb),0.8)] shadow-[0_0_30px_rgba(var(--primary-rgb),0.4)] scale-105"
                        : "bg-[var(--bg-secondary)] hover:bg-[var(--bg-tertiary)] text-[var(--text-primary)] border-[var(--border-card)] hover:border-[rgba(var(--primary-rgb),0.4)]"
                }`}
                title="AquaSense Voice Assistant" aria-expanded={isExpanded}
            >
                <div className="relative flex items-center justify-center">
                    {isPlaying ? (
                        <Volume2 size={18} className="animate-pulse" />
                    ) : (
                        <Sparkles size={18} className="text-[var(--accent-cyan)] group-hover:scale-110 transition-transform" />
                    )}
                    {isPlaying && (
                        <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
                    )}
                </div>
                <span className="text-[12px] font-semibold tracking-wide hidden sm:inline">
                    {isPlaying ? "Speaking…" : "Voice Assistant"}
                </span>
                {isExpanded ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            </button>
        </div>
    );
}
