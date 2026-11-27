import { useState, useEffect, useRef, useCallback } from "react";
import {
    Sparkles,
    Volume2,
    VolumeX,
    Volume1,
    Play,
    Pause,
    Square,
    RotateCcw,
    Settings,
    Zap,
    Check,
    Copy,
    ChevronDown,
    ChevronUp,
    Radio,
    Key,
    Mic,
    MicOff,
    Download,
    SkipBack,
    SkipForward,
    MessageSquare,
    HelpCircle,
    SlidersHorizontal,
    Activity,
} from "lucide-react";
import { speechVoice } from "../utils/speechVoice";
import {
    generateWaterQualitySummary,
    generateAiAudioWav,
    askWaterQualityVoiceAssistant,
    downloadAudioWavFile,
    getGeminiApiKey,
    setGeminiApiKey,
    getVoiceMode,
    setVoiceMode,
    getSelectedAiVoice,
    setSelectedAiVoice,
    getSummaryStyle,
    setSummaryStyle,
    getVoiceLanguage,
    setVoiceLanguage,
    AI_VOICES,
    SUMMARY_STYLES,
    VOICE_LANGUAGES,
    extractDataMetrics,
    toBanglaDigits,
} from "../utils/geminiVoiceSummary";
import { SPEECH_LANG_CODES } from "../utils/speechVoice";

const QUICK_QUESTIONS = {
    en: [
        { label: "Is this water safe to drink?", icon: "💧" },
        { label: "Which readings are outside safe limits?", icon: "⚠️" },
        { label: "Explain the pH and turbidity levels", icon: "🧪" },
        { label: "What treatment do you recommend?", icon: "🛠️" },
    ],
    bn: [
        { label: "এই পানি কি পান করার জন্য নিরাপদ?", icon: "💧" },
        { label: "কোন মানগুলো নিরাপদ সীমার বাইরে?", icon: "⚠️" },
        { label: "পিএইচ ও ঘোলাভাবের অবস্থা ব্যাখ্যা করুন", icon: "🧪" },
        { label: "কী ধরনের পরিশোধন প্রয়োজন?", icon: "🛠️" },
    ],
};

const STAGE_TITLES = {
    en: ["1. Overall Result", "2. Key Readings", "3. Recommended Action"],
    bn: ["১. সার্বিক ফলাফল", "২. প্রধান তথ্য", "৩. করণীয়"],
};

const TEST_PHRASE = {
    en: "This is the AquaSense voice assistant. Audio is working correctly.",
    bn: "এটি অ্যাকোয়াসেন্স ভয়েস সহকারী। অডিও সঠিকভাবে কাজ করছে।",
};

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5];

function loadSavedRate() {
    try {
        const saved = parseFloat(localStorage.getItem("aquasense_voice_rate"));
        if (!Number.isFinite(saved)) return 1;
        // Snap old saved values (e.g. 0.95) to the nearest available speed button.
        return SPEED_OPTIONS.reduce((best, r) => (Math.abs(r - saved) < Math.abs(best - saved) ? r : best), 1);
    } catch {
        return 1;
    }
}

export default function AiVoiceSummaryCard({ data, fileName }) {
    const [summaryText, setSummaryText] = useState("");
    const [audioWavUrl, setAudioWavUrl] = useState(null);
    const [isGenerating, setIsGenerating] = useState(false);
    const [isGeneratingAudio, setIsGeneratingAudio] = useState(false);
    const [voiceState, setVoiceState] = useState("idle"); // 'idle' | 'generating' | 'speaking' | 'paused' | 'listening' | 'answering'
    const [mode, setMode] = useState(() => getVoiceMode()); // 'manual' | 'auto'
    const [selectedVoice, setSelectedVoice] = useState(() => getSelectedAiVoice());
    const [summaryStyle, setSummaryStyleState] = useState(() => getSummaryStyle());
    const [language, setLanguage] = useState(() => getVoiceLanguage()); // 'en' | 'bn'
    const [speechRate, setSpeechRate] = useState(loadSavedRate);
    const [volume, setVolume] = useState(1.0);
    const [isMuted, setIsMuted] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [currentSentenceIndex, setCurrentSentenceIndex] = useState(-1);

    const [showSettings, setShowSettings] = useState(false);
    const [activeTab, setActiveTab] = useState("briefing"); // 'briefing' | 'qa'
    const [apiKeyInput, setApiKeyInput] = useState(() => getGeminiApiKey());
    const [savedKeySuccess, setSavedKeySuccess] = useState(false);
    const [copied, setCopied] = useState(false);
    const [isExpanded, setIsExpanded] = useState(true);

    // Q&A Voice State
    const [qaQuestion, setQaQuestion] = useState("");
    const [qaAnswer, setQaAnswer] = useState("");
    const [isListening, setIsListening] = useState(false);
    const [speechRecognitionSupported, setSpeechRecognitionSupported] = useState(() => {
        if (typeof window === "undefined") return false;
        return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
    });

    const canvasRef = useRef(null);
    const animationFrameRef = useRef(null);
    const activeDataSignature = useRef(null);
    const recognitionRef = useRef(null);
    const handleAskQuestionRef = useRef(null);
    const transcriptRef = useRef("");
    // Incremented for every new generate/ask request; stale results are ignored.
    const requestIdRef = useRef(0);
    const [micError, setMicError] = useState("");

    // Stop speaking when user unmounts
    useEffect(() => {
        return () => {
            speechVoice.stop();
            if (animationFrameRef.current) {
                cancelAnimationFrame(animationFrameRef.current);
            }
            if (recognitionRef.current) {
                try { recognitionRef.current.abort(); } catch {}
            }
        };
    }, []);

    // Speech Recognition setup (Voice Input)
    useEffect(() => {
        if (typeof window === "undefined") return;

        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognition) {
            setSpeechRecognitionSupported(false);
            return;
        }

        try {
            const recognition = new SpeechRecognition();
            recognition.continuous = false;
            recognition.interimResults = true;
            recognition.lang = SPEECH_LANG_CODES[getVoiceLanguage()] || "en-US";

            recognition.onstart = () => {
                transcriptRef.current = "";
                setMicError("");
                setIsListening(true);
                setVoiceState("listening");
            };

            recognition.onresult = (event) => {
                const transcript = Array.from(event.results)
                    .map(r => r[0].transcript)
                    .join("");
                transcriptRef.current = transcript;
                setQaQuestion(transcript);
            };

            recognition.onerror = (e) => {
                if (e.error === "aborted") return;
                console.warn("Speech recognition error:", e.error);
                const lang = getVoiceLanguage();
                const messages = {
                    "not-allowed": lang === "bn" ? "মাইক্রোফোন ব্যবহারের অনুমতি দেওয়া হয়নি। ব্রাউজারের সেটিংসে অনুমতি দিন।" : "Microphone access was blocked. Please allow it in your browser settings.",
                    "service-not-allowed": lang === "bn" ? "মাইক্রোফোন ব্যবহারের অনুমতি দেওয়া হয়নি। ব্রাউজারের সেটিংসে অনুমতি দিন।" : "Microphone access was blocked. Please allow it in your browser settings.",
                    "no-speech": lang === "bn" ? "কোনো কথা শোনা যায়নি। আবার চেষ্টা করুন।" : "No speech was detected. Please try again.",
                    "audio-capture": lang === "bn" ? "কোনো মাইক্রোফোন পাওয়া যায়নি।" : "No microphone was found.",
                    "network": lang === "bn" ? "ভয়েস শনাক্তকরণের জন্য ইন্টারনেট সংযোগ প্রয়োজন।" : "Voice input needs an internet connection.",
                };
                setMicError(messages[e.error] || (lang === "bn" ? "ভয়েস ইনপুট কাজ করেনি। আবার চেষ্টা করুন।" : "Voice input did not work. Please try again."));
                transcriptRef.current = "";
                setIsListening(false);
                setVoiceState("idle");
            };

            recognition.onend = () => {
                setIsListening(false);
                // Answer automatically once a question has been captured.
                const spoken = transcriptRef.current.trim();
                transcriptRef.current = "";
                if (spoken.length > 3) {
                    handleAskQuestionRef.current?.(spoken);
                } else {
                    setVoiceState((prev) => (prev === "listening" ? "idle" : prev));
                }
            };

            recognitionRef.current = recognition;
        } catch (err) {
            console.warn("Speech recognition initialization error:", err);
        }
    }, []);

    // Keep speech recognition in the selected language
    useEffect(() => {
        if (recognitionRef.current) {
            recognitionRef.current.lang = SPEECH_LANG_CODES[language] || "en-US";
        }
    }, [language]);

    // Stay in sync when audio is paused, resumed or stopped from elsewhere (e.g. the floating assistant).
    useEffect(() => {
        const onVoiceState = (e) => {
            const state = e.detail;
            setVoiceState((prev) => {
                if (state === "paused" && prev === "speaking") return "paused";
                if (state === "playing" && (prev === "paused" || prev === "idle" || prev === "ended")) return "speaking";
                if ((state === "stopped" || state === "ended") && (prev === "speaking" || prev === "paused")) {
                    return state === "ended" ? "ended" : "idle";
                }
                return prev;
            });
            if (state === "stopped" || state === "ended") setCurrentSentenceIndex(-1);
        };
        window.addEventListener("aquasense:voice-state", onVoiceState);
        return () => window.removeEventListener("aquasense:voice-state", onVoiceState);
    }, []);

    // Interactive Animated Soundwave Canvas
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const ctx = canvas.getContext("2d");
        let phase = 0;

        const renderWave = () => {
            const width = canvas.width;
            const height = canvas.height;
            ctx.clearRect(0, 0, width, height);

            const isSpeakingNow = voiceState === "speaking";
            const isListeningNow = voiceState === "listening";
            const isGeneratingNow = voiceState === "generating" || isGenerating || isGeneratingAudio;

            const barCount = 36;
            const barWidth = width / barCount - 2;
            const midY = height / 2;

            for (let i = 0; i < barCount; i++) {
                const norm = i / barCount;
                let barHeight = 4;

                if (isSpeakingNow) {
                    const wave1 = Math.sin(phase * 3 + i * 0.4) * 0.5 + 0.5;
                    const wave2 = Math.cos(phase * 2 + i * 0.2) * 0.5 + 0.5;
                    const centerFactor = 1 - Math.abs(norm - 0.5) * 1.5;
                    barHeight = Math.max(4, (wave1 * wave2 * (height * 0.75)) * Math.max(0.2, centerFactor));
                } else if (isListeningNow) {
                    const wave = Math.sin(phase * 4 + i * 0.6) * 0.5 + 0.5;
                    barHeight = Math.max(5, wave * (height * 0.6));
                } else if (isGeneratingNow) {
                    const pulse = Math.sin(phase * 2.5 + i * 0.3) * 0.5 + 0.5;
                    barHeight = Math.max(3, pulse * (height * 0.45));
                } else {
                    // Gentle idle wave
                    const idle = Math.sin(phase * 0.8 + i * 0.2) * 0.5 + 0.5;
                    barHeight = Math.max(3, idle * 8);
                }

                const x = i * (barWidth + 2);
                const y = midY - barHeight / 2;

                const gradient = ctx.createLinearGradient(0, y, 0, y + barHeight);
                if (isSpeakingNow) {
                    gradient.addColorStop(0, "#2563eb");
                    gradient.addColorStop(0.5, "#0ea5e9");
                    gradient.addColorStop(1, "#3b82f6");
                } else if (isListeningNow) {
                    gradient.addColorStop(0, "#ef4444");
                    gradient.addColorStop(1, "#f59e0b");
                } else if (isGeneratingNow) {
                    gradient.addColorStop(0, "#8b5cf6");
                    gradient.addColorStop(1, "#2563eb");
                } else {
                    gradient.addColorStop(0, "rgba(37, 99, 235, 0.4)");
                    gradient.addColorStop(1, "rgba(13, 148, 136, 0.2)");
                }

                ctx.fillStyle = gradient;
                ctx.beginPath();
                ctx.roundRect(x, y, barWidth, barHeight, 2);
                ctx.fill();
            }

            phase += isSpeakingNow ? 0.08 : isListeningNow ? 0.12 : isGeneratingNow ? 0.06 : 0.02;
            animationFrameRef.current = requestAnimationFrame(renderWave);
        };

        renderWave();

        return () => {
            if (animationFrameRef.current) {
                cancelAnimationFrame(animationFrameRef.current);
            }
        };
    }, [voiceState, isGenerating, isGeneratingAudio]);

    // Handle audio timeline update from manager
    const handleTimeUpdate = useCallback(({ currentTime: cTime, duration: dur }) => {
        setCurrentTime(cTime);
        setDuration(dur);
    }, []);

    const handleSentenceChange = useCallback((index) => {
        setCurrentSentenceIndex(index);
    }, []);

    const playAudioBriefing = useCallback((text, wavUrl, { isSummary = true } = {}) => {
        setCurrentSentenceIndex(-1);
        const audioOptions = {
            rate: speechRate,
            lang: language,
            sentenceCount: text ? text.split(/(?<=[.!?।])\s+/).filter(Boolean).length : 3,
            volume: isMuted ? 0 : volume,
            onStart: () => setVoiceState("speaking"),
            onEnd: () => {
                setVoiceState("ended");
                setCurrentSentenceIndex(-1);
            },
            onTimeUpdate: handleTimeUpdate,
            // Only the summary has sentence cards to highlight; Q&A answers do not.
            onSentenceChange: isSummary ? handleSentenceChange : undefined,
        };

        if (wavUrl) {
            speechVoice.playNeuralAudio(wavUrl, {
                ...audioOptions,
                onError: () => {
                    // Fallback to browser synthesis if audio element fails
                    if (text) {
                        speechVoice.speak(text, {
                            ...audioOptions,
                            onError: () => setVoiceState("idle"),
                        });
                    } else {
                        setVoiceState("idle");
                    }
                },
            });
        } else if (text) {
            speechVoice.speak(text, {
                ...audioOptions,
                onError: () => setVoiceState("idle"),
            });
        }
    }, [speechRate, language, volume, isMuted, handleTimeUpdate, handleSentenceChange]);

    const handleGenerateAndPlay = useCallback(async (autoPlay = false, forcedStyle = null) => {
        if (!data) return;

        const requestId = ++requestIdRef.current;
        const isCurrent = () => requestId === requestIdRef.current;
        speechVoice.stop();
        setIsGenerating(true);
        setVoiceState("generating");
        setAudioWavUrl(null);
        setCurrentTime(0);
        setDuration(0);
        setCurrentSentenceIndex(-1);

        const currentStyle = forcedStyle || summaryStyle;

        try {
            // Step 1: Generate concise 3-sentence summary text
            const summary = await generateWaterQualitySummary(data, fileName, currentStyle, language);
            if (!isCurrent()) return; // a newer request (style/language change) replaced this one
            setSummaryText(summary);
            setIsGenerating(false);

            // Step 2: Generate natural Neural AI WAV speech
            setIsGeneratingAudio(true);
            const wavUrl = await generateAiAudioWav(summary, selectedVoice, language);
            if (!isCurrent()) return;
            setAudioWavUrl(wavUrl);
            setIsGeneratingAudio(false);

            // Step 3: Trigger playback
            if (autoPlay || mode === "auto") {
                playAudioBriefing(summary, wavUrl);
            } else {
                setVoiceState("idle");
            }
        } catch (err) {
            console.error("Failed to generate summary or audio:", err);
            if (isCurrent()) setVoiceState("idle");
        } finally {
            if (isCurrent()) {
                setIsGenerating(false);
                setIsGeneratingAudio(false);
            }
        }
    }, [data, fileName, mode, selectedVoice, summaryStyle, language, playAudioBriefing]);

    // Handle Auto-Play when dataset changes or when mode switches to Auto
    useEffect(() => {
        if (!data) return;

        // Style changes are handled by handleStyleChange, so they are not part of the signature.
        const signature = `${data.fileId || data.metadata?.id || ""}-${fileName || ""}-${data.summary?.total || 0}-${data.summary?.safe || 0}-${language}`;

        if (activeDataSignature.current !== signature) {
            activeDataSignature.current = signature;
            requestIdRef.current++; // cancel any request for the previous dataset/language
            setIsGenerating(false);
            setIsGeneratingAudio(false);
            setSummaryText("");
            setAudioWavUrl(null);
            setVoiceState("idle");
            setCurrentTime(0);
            setDuration(0);

            if (mode === "auto") {
                handleGenerateAndPlay(true);
            }
        }
    }, [data, fileName, mode, language, handleGenerateAndPlay]);

    // Handle "play" requests from the floating assistant (now, or right after this page opens).
    const playRequestRef = useRef(null);
    playRequestRef.current = () => {
        if (voiceState === "speaking" || voiceState === "generating" || isGenerating || isGeneratingAudio) return;
        if (voiceState === "paused") {
            speechVoice.resume();
            setVoiceState("speaking");
        } else if (summaryText) {
            playSummary();
        } else {
            handleGenerateAndPlay(true);
        }
    };
    useEffect(() => {
        const consume = () => {
            try { sessionStorage.removeItem("aquasense_play_on_open"); } catch { /* ignore */ }
            playRequestRef.current?.();
        };
        let pending = false;
        try { pending = sessionStorage.getItem("aquasense_play_on_open") === "1"; } catch { /* ignore */ }
        // Wait one tick so the dataset-reset effect above runs first.
        const timer = pending ? setTimeout(consume, 0) : null;
        window.addEventListener("aquasense:play-summary", consume);
        return () => {
            if (timer) clearTimeout(timer);
            window.removeEventListener("aquasense:play-summary", consume);
        };
    }, []);

    const handleLanguageChange = (newLang) => {
        if (newLang === language) return;
        speechVoice.stop();
        setLanguage(newLang);
        setVoiceLanguage(newLang);
        setQaAnswer("");
        setQaQuestion("");
        setMicError("");
        if (isListening) {
            try { recognitionRef.current?.abort(); } catch { /* ignore */ }
            setIsListening(false);
        }
        // The effect above clears the old briefing (and regenerates it in Auto mode).
    };

    const handleModeChange = (newMode) => {
        setMode(newMode);
        setVoiceMode(newMode);

        // Switching to Auto starts the summary only when nothing is playing, paused or loading.
        const busy = ["speaking", "paused", "generating", "listening"].includes(voiceState) || isGenerating || isGeneratingAudio;
        if (newMode === "auto" && data && !busy) {
            if (summaryText) {
                playSummary();
            } else {
                handleGenerateAndPlay(true);
            }
        }
    };

    const handleStyleChange = (styleId) => {
        if (styleId === summaryStyle && (summaryText || isGenerating)) return;
        setSummaryStyleState(styleId);
        setSummaryStyle(styleId);
        setAudioWavUrl(null);
        setSummaryText("");
        handleGenerateAndPlay(true, styleId);
    };

    // Plays the current summary. If the AI voice was changed since it was generated,
    // the audio is re-created with the new voice first (instead of silently using the browser voice).
    const playSummary = async () => {
        if (!summaryText) return;
        if (audioWavUrl) {
            playAudioBriefing(summaryText, audioWavUrl);
            return;
        }
        const requestId = ++requestIdRef.current;
        setIsGeneratingAudio(true);
        setVoiceState("generating");
        try {
            const wavUrl = await generateAiAudioWav(summaryText, selectedVoice, language);
            if (requestId !== requestIdRef.current) return;
            setAudioWavUrl(wavUrl);
            playAudioBriefing(summaryText, wavUrl);
        } finally {
            if (requestId === requestIdRef.current) setIsGeneratingAudio(false);
        }
    };

    const handlePlayPause = () => {
        if (voiceState === "speaking") {
            speechVoice.pause();
            setVoiceState("paused");
        } else if (voiceState === "paused") {
            speechVoice.resume();
            setVoiceState("speaking");
        } else {
            // Idle or ended: replay the existing briefing (neural audio or browser voice)
            if (summaryText) {
                playSummary();
            } else {
                handleGenerateAndPlay(true);
            }
        }
    };

    const handleStop = () => {
        speechVoice.stop();
        setVoiceState("idle");
        setCurrentTime(0);
        setCurrentSentenceIndex(-1);
    };

    // While the user drags the seek bar, show their position and seek once on release,
    // so playback updates don't pull the thumb back and speech doesn't restart on every move.
    const [scrubValue, setScrubValue] = useState(null);
    const isDraggingSeekRef = useRef(false);
    const commitSeek = (percent) => {
        if (Number.isFinite(percent)) speechVoice.seekPercent(percent);
        setScrubValue(null);
    };
    const handleSeek = (e) => {
        const percent = parseFloat(e.target.value);
        setScrubValue(percent);
        if (!isDraggingSeekRef.current) commitSeek(percent); // keyboard arrows / single click
    };
    const handleSeekStart = () => {
        isDraggingSeekRef.current = true;
    };
    const handleSeekEnd = (e) => {
        if (!isDraggingSeekRef.current) return;
        isDraggingSeekRef.current = false;
        commitSeek(parseFloat(e.target.value));
    };

    const handleSkip = (seconds) => {
        speechVoice.skip(seconds);
    };

    const handleVolumeChange = (newVol) => {
        const val = parseFloat(newVol);
        setVolume(val);
        setIsMuted(val === 0);
        speechVoice.setVolume(val);
    };

    const toggleMute = () => {
        if (isMuted || volume === 0) {
            // If the slider was dragged to 0, unmute to full volume so the slider and sound match.
            const restored = volume > 0 ? volume : 1.0;
            setVolume(restored);
            setIsMuted(false);
            speechVoice.setVolume(restored, { immediate: true });
        } else {
            setIsMuted(true);
            speechVoice.setVolume(0, { immediate: true });
        }
    };

    const handleDownloadAudio = () => {
        if (!audioWavUrl) return;
        const name = `AquaSense_${fileName ? fileName.replace(/[^a-zA-Z0-9]/g, "_") : "Report"}_briefing_${language}.wav`;
        downloadAudioWavFile(audioWavUrl, name);
    };

    // Voice Q&A asking
    const handleAskQuestion = async (customQ = null) => {
        const questionToAsk = customQ || qaQuestion;
        if (!questionToAsk || !questionToAsk.trim() || !data) return;

        const requestId = ++requestIdRef.current;
        const isCurrent = () => requestId === requestIdRef.current;
        speechVoice.stop();
        setMicError("");
        setVoiceState("generating");
        setIsGenerating(true);
        setActiveTab("qa");

        try {
            const answer = await askWaterQualityVoiceAssistant(questionToAsk, data, fileName, language);
            if (!isCurrent()) return;
            setQaAnswer(answer);
            setIsGenerating(false);

            // Generate voice speech for the answer
            setIsGeneratingAudio(true);
            const answerWav = await generateAiAudioWav(answer, selectedVoice, language);
            if (!isCurrent()) return;
            setIsGeneratingAudio(false);

            // Play answer aloud
            playAudioBriefing(answer, answerWav, { isSummary: false });
        } catch (err) {
            console.error("Failed to answer question by voice:", err);
            if (isCurrent()) setVoiceState("idle");
        } finally {
            if (isCurrent()) {
                setIsGenerating(false);
                setIsGeneratingAudio(false);
            }
        }
    };
    handleAskQuestionRef.current = handleAskQuestion;

    const toggleListening = () => {
        if (!recognitionRef.current) return;

        if (isListening) {
            // Stopping submits whatever was heard (handled in recognition.onend).
            try { recognitionRef.current.stop(); } catch { /* ignore */ }
        } else {
            speechVoice.stop();
            setQaQuestion("");
            setMicError("");
            recognitionRef.current.lang = SPEECH_LANG_CODES[language] || "en-US";
            try {
                recognitionRef.current.start();
            } catch (err) {
                console.warn("Could not start speech recognition:", err);
            }
        }
    };

    const handleTestNeuralVoice = async () => {
        if (isGenerating || isGeneratingAudio) return;
        const requestId = ++requestIdRef.current;
        speechVoice.stop();
        setVoiceState("generating");
        setIsGeneratingAudio(true);
        const testText = TEST_PHRASE[language] || TEST_PHRASE.en;
        const wavUrl = await generateAiAudioWav(testText, selectedVoice, language);
        if (requestId !== requestIdRef.current) return;
        setIsGeneratingAudio(false);
        if (wavUrl) {
            speechVoice.playNeuralAudio(wavUrl, {
                rate: speechRate,
                sentenceCount: 2,
                volume: isMuted ? 0 : volume,
                onStart: () => setVoiceState("speaking"),
                onEnd: () => setVoiceState("idle"),
                onError: () => {
                    speechVoice.speak(testText, {
                        rate: speechRate,
                        lang: language,
                        volume: isMuted ? 0 : volume,
                        onStart: () => setVoiceState("speaking"),
                        onEnd: () => setVoiceState("idle"),
                        onError: () => setVoiceState("idle"),
                    });
                },
            });
        } else {
            speechVoice.speak(testText, {
                rate: speechRate,
                lang: language,
                volume: isMuted ? 0 : volume,
                onStart: () => setVoiceState("speaking"),
                onEnd: () => setVoiceState("idle"),
                onError: () => setVoiceState("idle"),
            });
        }
    };

    const handleVoiceSelect = (voiceId) => {
        setSelectedVoice(voiceId);
        setSelectedAiVoice(voiceId);
        setAudioWavUrl(null);
    };

    const handleRateChange = (rate) => {
        setSpeechRate(rate);
        localStorage.setItem("aquasense_voice_rate", String(rate));
        speechVoice.setPlaybackRate(rate);
    };

    const handleSaveApiKey = () => {
        setGeminiApiKey(apiKeyInput);
        setSavedKeySuccess(true);
        setTimeout(() => setSavedKeySuccess(false), 2500);
    };

    const handleCopy = () => {
        const textToCopy = activeTab === "qa" && qaAnswer ? qaAnswer : summaryText;
        if (!textToCopy) return;
        const done = () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        };
        const fallbackCopy = () => {
            // Fallback for browsers/contexts where the Clipboard API is unavailable or blocked.
            const ta = document.createElement("textarea");
            ta.value = textToCopy;
            ta.setAttribute("readonly", "");
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            try { if (document.execCommand("copy")) done(); } catch { /* ignore */ }
            document.body.removeChild(ta);
        };
        if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(textToCopy).then(done).catch(fallbackCopy);
        } else {
            fallbackCopy();
        }
    };

    const formatTime = (secs) => {
        if (isNaN(secs) || secs < 0) return "0:00";
        const m = Math.floor(secs / 60);
        const s = Math.floor(secs % 60);
        return `${m}:${s < 10 ? "0" : ""}${s}`;
    };

    // Split summary text into 3 sentences for synced karaoke highlight
    const summarySentences = summaryText
        ? summaryText.split(/(?<=[.!?।])\s+/).filter(Boolean)
        : [];

    const metrics = data ? extractDataMetrics(data) : null;

    if (!data) return null;

    const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;

    return (
        <div className="glass-card-static p-5 sm:p-6 animate-fade-in-up relative overflow-clip border border-[var(--border-card)] shadow-xl">
            {/* Ambient Background Glow matching voice state */}
            <div
                className="absolute -top-24 -right-24 w-64 h-64 rounded-full pointer-events-none opacity-25 blur-3xl transition-all duration-700"
                style={{
                    background:
                        voiceState === "speaking"
                            ? "var(--gradient-cyan)"
                            : voiceState === "listening"
                            ? "var(--gradient-danger)"
                            : voiceState === "generating"
                            ? "var(--gradient-indigo)"
                            : "var(--gradient-blue)",
                }}
            />

            {/* Header */}
            <div className="flex items-center justify-between flex-wrap gap-4 pb-4 border-b border-[var(--border-subtle)]">
                <div className="flex items-center gap-3">
                    <div
                        className="w-11 h-11 rounded-2xl flex items-center justify-center relative transition-all duration-300 shadow-md"
                        style={{
                            background:
                                voiceState === "speaking"
                                    ? "linear-gradient(135deg, rgba(var(--primary-rgb), 0.25), rgba(var(--teal-rgb), 0.25))"
                                    : voiceState === "listening"
                                    ? "linear-gradient(135deg, rgba(239, 68, 68, 0.25), rgba(245, 158, 11, 0.25))"
                                    : "rgba(var(--fg-rgb), 0.05)",
                            border:
                                voiceState === "speaking"
                                    ? "1px solid rgba(var(--primary-rgb), 0.5)"
                                    : voiceState === "listening"
                                    ? "1px solid rgba(239, 68, 68, 0.5)"
                                    : "1px solid var(--border-subtle)",
                        }}
                    >
                        {voiceState === "speaking" ? (
                            <Volume2 size={22} className="text-[var(--accent-cyan)] animate-pulse" />
                        ) : voiceState === "listening" ? (
                            <Mic size={22} className="text-[var(--accent-rose)] animate-bounce" />
                        ) : (
                            <Sparkles size={22} className="text-[var(--accent-cyan)]" />
                        )}
                        {(voiceState === "speaking" || voiceState === "listening") && (
                            <span
                                className={`absolute -top-1 -right-1 w-3 h-3 rounded-full animate-ping ${
                                    voiceState === "listening" ? "bg-[var(--accent-rose)]" : "bg-[var(--accent-emerald)]"
                                }`}
                            />
                        )}
                    </div>
                    <div>
                        <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-[16px] font-bold tracking-wide" style={{ color: "var(--text-primary)" }}>
                                AquaSense Voice Assistant
                            </h3>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[rgba(var(--primary-rgb),0.12)] text-[var(--accent-cyan)] border border-[rgba(var(--primary-rgb),0.25)]">
                                AI Voice: {selectedVoice}
                            </span>
                            {metrics && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--bg-secondary)] text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                                    {language === "bn" ? `${toBanglaDigits(metrics.safePct)}% নিরাপদ` : `${metrics.safePct}% Safe`}
                                </span>
                            )}
                        </div>
                        <p className="text-[12px]" style={{ color: "var(--text-secondary)" }}>
                            Spoken water quality summaries and voice Q&amp;A in English or Bangla
                        </p>
                    </div>
                </div>

                {/* Right Header Controls: Language, Mode Selector & Settings */}
                <div className="flex items-center gap-2 flex-wrap">
                    {/* Language Toggle */}
                    <div
                        className="flex items-center bg-[var(--bg-secondary)] p-1 rounded-xl border border-[var(--border-subtle)]"
                        role="group"
                        aria-label="Voice language"
                    >
                        {VOICE_LANGUAGES.map((l) => (
                            <button
                                key={l.id}
                                type="button"
                                onClick={() => handleLanguageChange(l.id)}
                                aria-pressed={language === l.id}
                                className={`px-3 py-1 text-[11px] font-medium rounded-lg transition-all ${
                                    language === l.id
                                        ? "bg-[rgba(var(--primary-rgb),0.18)] text-[var(--accent-cyan)] font-semibold shadow-sm"
                                        : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                                }`}
                                title={l.id === "bn" ? "Speak in Bangla" : "Speak in English"}
                            >
                                {l.label}
                            </button>
                        ))}
                    </div>

                    {/* Auto vs Manual Segmented Toggle */}
                    <div className="flex items-center bg-[var(--bg-secondary)] p-1 rounded-xl border border-[var(--border-subtle)]">
                        <button
                            type="button"
                            onClick={() => handleModeChange("manual")}
                            className={`px-3 py-1 text-[11px] font-medium rounded-lg transition-all flex items-center gap-1.5 ${
                                mode === "manual"
                                    ? "bg-[rgba(var(--fg-rgb),0.1)] text-[var(--text-primary)] shadow-sm font-semibold"
                                    : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                            }`}
                            title="Manual: press Play to hear the summary"
                        >
                            <Radio size={12} className={mode === "manual" ? "text-[var(--accent-cyan)]" : ""} />
                            Manual
                        </button>
                        <button
                            type="button"
                            onClick={() => handleModeChange("auto")}
                            className={`px-3 py-1 text-[11px] font-medium rounded-lg transition-all flex items-center gap-1.5 ${
                                mode === "auto"
                                    ? "bg-[linear-gradient(135deg,rgba(var(--primary-rgb),0.2),rgba(var(--teal-rgb),0.2))] text-[var(--accent-cyan)] border border-[rgba(var(--primary-rgb),0.3)] shadow-sm font-semibold"
                                    : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                            }`}
                            title="Auto: the summary plays when a dataset loads"
                        >
                            <Zap size={12} className={mode === "auto" ? "text-[var(--accent-cyan)] fill-[var(--accent-cyan)]" : ""} />
                            Auto Play
                        </button>
                    </div>

                    {/* Settings Cog */}
                    <button
                        type="button"
                        onClick={() => setShowSettings(!showSettings)}
                        className={`p-2 rounded-xl border transition-all ${
                            showSettings
                                ? "border-[var(--accent-cyan)] text-[var(--accent-cyan)] bg-[rgba(var(--primary-rgb),0.1)] shadow-[0_0_12px_rgba(var(--primary-rgb),0.2)]"
                                : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)]"
                        }`}
                        title="Voice and API key settings"
                        aria-label="Voice and API key settings"
                        aria-expanded={showSettings}
                    >
                        <Settings size={16} />
                    </button>
                </div>
            </div>

            {/* Settings Drawer (Collapsible) */}
            {showSettings && (
                <div className="mt-4 p-4 rounded-2xl bg-[var(--bg-secondary)] border border-[var(--border-card)] animate-fade-in-up space-y-4">
                    {/* Natural Voice Persona Selection */}
                    <div>
                        <div className="flex items-center justify-between mb-2">
                            <span className="text-[12px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                                <Sparkles size={14} className="text-[var(--accent-cyan)]" />
                                AI Voice
                            </span>
                            <button
                                type="button"
                                onClick={handleTestNeuralVoice}
                                disabled={isGenerating || isGeneratingAudio}
                                className="text-[11px] text-[var(--accent-cyan)] hover:underline flex items-center gap-1 font-medium disabled:opacity-40 disabled:no-underline"
                            >
                                <Volume2 size={12} /> Test Voice
                            </button>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                            {AI_VOICES.map((v) => (
                                <button
                                    key={v.id}
                                    type="button"
                                    onClick={() => handleVoiceSelect(v.id)}
                                    aria-pressed={selectedVoice === v.id}
                                    className={`p-2.5 rounded-xl border text-left transition-all ${
                                        selectedVoice === v.id
                                            ? "border-[var(--accent-cyan)] bg-[rgba(var(--primary-rgb),0.12)] shadow-sm"
                                            : "border-[var(--border-subtle)] bg-[var(--bg-primary)] hover:border-[rgba(var(--fg-rgb),0.15)]"
                                    }`}
                                >
                                    <div className="flex items-center justify-between mb-0.5">
                                        <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                                            {v.name}
                                        </span>
                                        <span className="text-[10px] text-[var(--text-muted)] font-mono">
                                            {v.gender}
                                        </span>
                                    </div>
                                    <p className="text-[10px] text-[var(--text-secondary)] truncate">
                                        {v.desc}
                                    </p>
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* API Key */}
                    <div className="pt-2 border-t border-[var(--border-subtle)]">
                        <div className="flex items-center justify-between mb-1.5">
                            <span className="text-[11px] font-medium text-[var(--text-secondary)] flex items-center gap-1">
                                <Key size={12} /> Google Gemini API Key
                            </span>
                            <span className="text-[10px] text-[var(--text-muted)] font-medium">Used for AI text and voice</span>
                        </div>
                        <div className="flex gap-2">
                            <input
                                type="password"
                                value={apiKeyInput}
                                onChange={(e) => setApiKeyInput(e.target.value)}
                                placeholder="Enter Google Gemini API Key"
                                className="flex-1 px-3 py-1.5 text-[12px] rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-cyan)]"
                            />
                            <button
                                type="button"
                                onClick={handleSaveApiKey}
                                disabled={!apiKeyInput.trim()}
                                className="btn-primary py-1.5 px-4 text-[12px] flex items-center gap-1.5 rounded-xl font-medium disabled:opacity-40"
                            >
                                {savedKeySuccess ? <Check size={14} /> : null}
                                {savedKeySuccess ? "Saved!" : "Save Key"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Mode & Navigation Tabs: Briefing vs Interactive Voice Q&A */}
            <div className="mt-4 flex items-center justify-between flex-wrap gap-3">
                <div className="flex items-center bg-[var(--bg-secondary)] p-1 rounded-xl border border-[var(--border-subtle)]">
                    <button
                        type="button"
                        onClick={() => setActiveTab("briefing")}
                        aria-pressed={activeTab === "briefing"}
                        className={`px-3.5 py-1.5 text-[12px] font-semibold rounded-lg transition-all flex items-center gap-1.5 ${
                            activeTab === "briefing"
                                ? "bg-[rgba(var(--primary-rgb),0.15)] text-[var(--accent-cyan)] shadow-sm"
                                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                    >
                        <Volume2 size={14} /> Summary
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab("qa")}
                        aria-pressed={activeTab === "qa"}
                        className={`px-3.5 py-1.5 text-[12px] font-semibold rounded-lg transition-all flex items-center gap-1.5 ${
                            activeTab === "qa"
                                ? "bg-[rgba(var(--primary-rgb),0.15)] text-[var(--accent-cyan)] shadow-sm"
                                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                    >
                        <MessageSquare size={14} /> Ask a Question
                    </button>
                </div>

                {/* Briefing Style Selector (When in Briefing tab) */}
                {activeTab === "briefing" && (
                    <div className="flex items-center gap-1.5 bg-[var(--bg-secondary)] p-1 rounded-xl border border-[var(--border-subtle)]">
                        <span className="text-[11px] text-[var(--text-muted)] px-2 flex items-center gap-1">
                            <SlidersHorizontal size={11} /> Style:
                        </span>
                        {SUMMARY_STYLES.map((st) => (
                            <button
                                key={st.id}
                                type="button"
                                onClick={() => handleStyleChange(st.id)}
                                aria-pressed={summaryStyle === st.id}
                                className={`px-2.5 py-1 text-[11px] font-medium rounded-lg transition-all ${
                                    summaryStyle === st.id
                                        ? "bg-[rgba(var(--fg-rgb),0.1)] text-[var(--text-primary)] font-semibold"
                                        : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                                }`}
                                title={st.desc}
                            >
                                {st.label}
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {/* Soundwave Visualizer Canvas Banner */}
            <div className="mt-4 relative rounded-2xl overflow-hidden bg-[rgba(0,0,0,0.35)] border border-[var(--border-subtle)] p-3">
                <canvas
                    ref={canvasRef}
                    width={560}
                    height={52}
                    className="w-full h-13 block"
                />

                {/* Visualizer Floating Status Pill */}
                <div className="absolute top-2 left-3 flex items-center gap-2">
                    <span
                        className={`w-2 h-2 rounded-full ${
                            voiceState === "speaking"
                                ? "bg-[var(--accent-cyan)] animate-ping"
                                : voiceState === "listening"
                                ? "bg-[var(--accent-rose)] animate-ping"
                                : voiceState === "generating"
                                ? "bg-[var(--accent-purple)] animate-pulse"
                                : "bg-[var(--text-muted)]"
                        }`}
                    />
                    <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                        {voiceState === "speaking"
                            ? "Speaking"
                            : voiceState === "listening"
                            ? "Listening…"
                            : voiceState === "generating"
                            ? "Preparing summary…"
                            : voiceState === "paused"
                            ? "Paused"
                            : "Ready"}
                    </span>
                </div>

                {/* Download Audio Button (if WAV ready) */}
                {audioWavUrl && (
                    <button
                        type="button"
                        onClick={handleDownloadAudio}
                        aria-label="Download audio"
                        className="absolute top-2 right-3 px-2 py-1 text-[10px] rounded-lg bg-[rgba(var(--fg-rgb),0.08)] hover:bg-[rgba(var(--fg-rgb),0.15)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] flex items-center gap-1 transition-all"
                        title="Download the audio as a WAV file"
                    >
                        <Download size={11} /> Download WAV
                    </button>
                )}
            </div>

            {/* Interactive Timeline Scrubber & Progress */}
            <div className="mt-3 px-1">
                <div className="flex items-center gap-3">
                    <span className="text-[11px] font-mono text-[var(--text-muted)] w-8 text-right">
                        {formatTime(currentTime)}
                    </span>
                    <div className="relative flex-1 flex items-center group">
                        <input
                            type="range"
                            min="0"
                            max="100"
                            step="0.5"
                            value={scrubValue ?? (progressPercent || 0)}
                            onChange={handleSeek}
                            onPointerDown={handleSeekStart}
                            onPointerUp={handleSeekEnd}
                            onPointerCancel={handleSeekEnd}
                            disabled={!(voiceState === "speaking" || voiceState === "paused")}
                            aria-label="Playback position"
                            className="w-full h-1.5 bg-[var(--bg-secondary)] rounded-lg appearance-none cursor-pointer accent-[var(--accent-cyan)]"
                            title="Seek"
                        />
                        <div
                            className="absolute left-0 top-0 h-1.5 rounded-lg pointer-events-none"
                            style={{
                                width: `${scrubValue ?? progressPercent}%`,
                                background: "var(--gradient-cyan)",
                            }}
                        />
                    </div>
                    <span className="text-[11px] font-mono text-[var(--text-muted)] w-8">
                        {formatTime(duration)}
                    </span>
                </div>
            </div>

            {/* Main Interactive Audio Control Bar */}
            <div className="mt-4 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
                {/* Audio Controls */}
                <div className="flex items-center gap-2 flex-wrap">
                    {/* Skip -5s */}
                    <button
                        type="button"
                        onClick={() => handleSkip(-5)}
                        disabled={!(voiceState === "speaking" || voiceState === "paused")}
                        aria-label="Back"
                        className="p-2.5 rounded-xl bg-[rgba(var(--fg-rgb),0.05)] hover:bg-[rgba(var(--fg-rgb),0.1)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] transition-all disabled:opacity-40"
                        title="Back"
                    >
                        <SkipBack size={15} />
                    </button>

                    {/* Primary Play / Pause Button */}
                    <button
                        type="button"
                        onClick={handlePlayPause}
                        aria-label={voiceState === "speaking" ? "Pause" : voiceState === "paused" ? "Resume" : "Play summary"}
                        disabled={isGenerating || isGeneratingAudio}
                        className={`h-11 px-5 rounded-2xl flex items-center gap-2.5 font-semibold text-[13px] transition-all shadow-lg ${
                            voiceState === "speaking"
                                ? "bg-[linear-gradient(135deg,#f59e0b,#d97706)] text-white shadow-[0_0_24px_rgba(245,158,11,0.35)]"
                                : "btn-primary shadow-[0_0_24px_rgba(var(--primary-rgb),0.25)]"
                        }`}
                        title={
                            voiceState === "speaking"
                                ? "Pause"
                                : voiceState === "paused"
                                ? "Resume"
                                : "Play summary"
                        }
                    >
                        {isGenerating || isGeneratingAudio ? (
                            <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        ) : voiceState === "speaking" ? (
                            <Pause size={17} className="fill-white" />
                        ) : (
                            <Play size={17} className="fill-white" />
                        )}
                        <span>
                            {isGenerating
                                ? "Analyzing…"
                                : isGeneratingAudio
                                ? "Preparing audio…"
                                : voiceState === "speaking"
                                ? "Pause"
                                : voiceState === "paused"
                                ? "Resume"
                                : summaryText
                                ? "Play Summary"
                                : "Generate Summary"}
                        </span>
                    </button>

                    {/* Skip +5s */}
                    <button
                        type="button"
                        onClick={() => handleSkip(5)}
                        disabled={!(voiceState === "speaking" || voiceState === "paused")}
                        aria-label="Forward"
                        className="p-2.5 rounded-xl bg-[rgba(var(--fg-rgb),0.05)] hover:bg-[rgba(var(--fg-rgb),0.1)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] transition-all disabled:opacity-40"
                        title="Forward"
                    >
                        <SkipForward size={15} />
                    </button>

                    {/* Stop Button */}
                    {(voiceState === "speaking" || voiceState === "paused") && (
                        <button
                            type="button"
                            onClick={handleStop}
                            aria-label="Stop"
                            className="p-2.5 rounded-xl bg-[rgba(var(--fg-rgb),0.06)] hover:bg-[rgba(239,68,68,0.15)] text-[var(--text-secondary)] hover:text-[var(--accent-rose)] border border-[var(--border-subtle)] transition-all"
                            title="Stop"
                        >
                            <Square size={16} />
                        </button>
                    )}

                    {/* Re-generate Button */}
                    <button
                        type="button"
                        onClick={() => handleGenerateAndPlay(true)}
                        disabled={isGenerating || isGeneratingAudio}
                        aria-label="Regenerate summary"
                        className="p-2.5 rounded-xl bg-[rgba(var(--fg-rgb),0.06)] hover:bg-[rgba(var(--fg-rgb),0.1)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] transition-all disabled:opacity-40"
                        title="Regenerate summary"
                    >
                        <RotateCcw size={15} className={isGenerating || isGeneratingAudio ? "animate-spin text-[var(--accent-cyan)]" : ""} />
                    </button>
                </div>

                {/* Secondary Controls: Speed & Volume */}
                <div className="flex items-center gap-3 self-start md:self-auto flex-wrap">
                    {/* Playback Speed Pills */}
                    <div
                        className="flex items-center bg-[var(--bg-secondary)] rounded-xl p-0.5 border border-[var(--border-subtle)]"
                        role="group"
                        aria-label="Playback speed"
                    >
                        {SPEED_OPTIONS.map((rate) => (
                            <button
                                key={rate}
                                type="button"
                                onClick={() => handleRateChange(rate)}
                                aria-pressed={speechRate === rate}
                                title={`Speed ${rate}x`}
                                className={`px-2 py-1 text-[11px] font-medium rounded-lg transition-all ${
                                    speechRate === rate
                                        ? "bg-[rgba(var(--primary-rgb),0.18)] text-[var(--accent-cyan)] font-semibold"
                                        : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                                }`}
                            >
                                {rate}x
                            </button>
                        ))}
                    </div>

                    {/* Volume Slider with Mute Toggle */}
                    <div className="flex items-center gap-1.5 bg-[var(--bg-secondary)] px-2.5 py-1.5 rounded-xl border border-[var(--border-subtle)]">
                        <button
                            type="button"
                            onClick={toggleMute}
                            aria-label={isMuted || volume === 0 ? "Unmute" : "Mute"}
                            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            title={isMuted ? "Unmute" : "Mute"}
                        >
                            {isMuted || volume === 0 ? (
                                <VolumeX size={15} className="text-[var(--accent-rose)]" />
                            ) : volume < 0.5 ? (
                                <Volume1 size={15} />
                            ) : (
                                <Volume2 size={15} />
                            )}
                        </button>
                        <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.05"
                            value={isMuted ? 0 : volume}
                            onChange={(e) => handleVolumeChange(e.target.value)}
                            aria-label="Volume"
                            className="w-16 h-1 bg-[var(--border-card)] rounded appearance-none cursor-pointer accent-[var(--accent-cyan)]"
                            title={`Volume: ${Math.round((isMuted ? 0 : volume) * 100)}%`}
                        />
                    </div>
                </div>
            </div>

            {/* TAB CONTENT: Spoken Briefing (with Synced Sentence Karaoke) */}
            {activeTab === "briefing" && (
                <div className="mt-5 space-y-3">
                    <div className="flex items-center justify-between pb-1">
                        <span className="text-[11px] uppercase tracking-wider font-semibold text-[var(--text-muted)] flex items-center gap-1.5">
                            <Activity size={13} className="text-[var(--accent-cyan)]" />
                            {language === "bn" ? "সারসংক্ষেপ" : "Summary Transcript"}
                        </span>
                        <div className="flex items-center gap-2">
                            {summaryText && (
                                <button
                                    type="button"
                                    onClick={handleCopy}
                                    className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-cyan)] flex items-center gap-1 transition-colors"
                                    title="Copy transcript"
                                >
                                    {copied ? <Check size={12} className="text-[var(--accent-emerald)]" /> : <Copy size={12} />}
                                    <span>{copied ? "Copied" : "Copy"}</span>
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={() => setIsExpanded(!isExpanded)}
                                aria-label={isExpanded ? "Collapse transcript" : "Expand transcript"}
                                aria-expanded={isExpanded}
                                className="text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                            >
                                {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            </button>
                        </div>
                    </div>

                    {isGenerating ? (
                        <div className="p-4 rounded-2xl bg-[rgba(0,0,0,0.25)] border border-[var(--border-subtle)] space-y-2.5">
                            <div className="skeleton h-4 w-full" />
                            <div className="skeleton h-4 w-5/6" />
                            <div className="skeleton h-4 w-4/6" />
                        </div>
                    ) : isExpanded && summarySentences.length > 0 ? (
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                            {summarySentences.map((sentence, idx) => {
                                const isSentenceActive = currentSentenceIndex === idx;
                                const stageTitles = STAGE_TITLES[language] || STAGE_TITLES.en;

                                return (
                                    <div
                                        key={idx}
                                        className={`p-3.5 rounded-2xl border transition-all duration-300 relative overflow-hidden ${
                                            isSentenceActive
                                                ? "border-[var(--accent-cyan)] bg-[rgba(var(--primary-rgb),0.12)] shadow-[0_0_20px_rgba(var(--primary-rgb),0.2)] scale-[1.01]"
                                                : "border-[var(--border-subtle)] bg-[rgba(0,0,0,0.2)] hover:border-[var(--border-card)]"
                                        }`}
                                    >
                                        {isSentenceActive && (
                                            <div className="absolute top-0 left-0 right-0 h-1 bg-[var(--gradient-cyan)]" />
                                        )}
                                        <div className="flex items-center justify-between mb-1.5">
                                            <span
                                                className={`text-[10px] font-bold uppercase tracking-wider ${
                                                    isSentenceActive ? "text-[var(--accent-cyan)]" : "text-[var(--text-muted)]"
                                                }`}
                                            >
                                                {stageTitles[idx] || `Sentence ${idx + 1}`}
                                            </span>
                                            {isSentenceActive && (
                                                <span className="w-2 h-2 rounded-full bg-[var(--accent-cyan)] animate-ping" />
                                            )}
                                        </div>
                                        <p
                                            className={`text-[12.5px] leading-relaxed transition-colors ${
                                                isSentenceActive
                                                    ? "text-[var(--text-primary)] font-medium"
                                                    : "text-[var(--text-secondary)]"
                                            }`}
                                        >
                                            {sentence}
                                        </p>
                                    </div>
                                );
                            })}
                        </div>
                    ) : isExpanded ? (
                        <div className="p-4 rounded-2xl bg-[rgba(0,0,0,0.2)] border border-[var(--border-subtle)] text-center py-6">
                            <p className="text-[13px] text-[var(--text-muted)]">
                                {language === "bn"
                                    ? "এই ডেটাসেটের সারসংক্ষেপ শুনতে \u201cGenerate Summary\u201d চাপুন।"
                                    : "Press \u201cGenerate Summary\u201d to hear a spoken summary of this dataset."}
                            </p>
                        </div>
                    ) : null}
                </div>
            )}

            {/* TAB CONTENT: Interactive Voice Q&A Assistant */}
            {activeTab === "qa" && (
                <div className="mt-5 p-4 rounded-2xl bg-[rgba(0,0,0,0.3)] border border-[var(--border-card)] space-y-4 animate-fade-in">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                        <div className="flex items-center gap-2">
                            <div className="w-8 h-8 rounded-xl bg-[rgba(var(--primary-rgb),0.15)] flex items-center justify-center">
                                <HelpCircle size={18} className="text-[var(--accent-cyan)]" />
                            </div>
                            <div>
                                <h4 className="text-[13px] font-semibold text-[var(--text-primary)]">
                                    {language === "bn" ? "ভয়েস বা লিখে প্রশ্ন করুন" : "Ask by Voice or Text"}
                                </h4>
                                <p className="text-[11px] text-[var(--text-secondary)]">
                                    {language === "bn"
                                        ? "বর্তমান ডেটাসেটের তথ্য থেকে উত্তর দেওয়া হবে"
                                        : "Answers are based on the samples in the current dataset"}
                                </p>
                            </div>
                        </div>

                        {/* Microphone Toggle Button */}
                        {speechRecognitionSupported ? (
                            <button
                                type="button"
                                onClick={toggleListening}
                                disabled={!isListening && (isGenerating || isGeneratingAudio)}
                                className={`px-4 py-2 rounded-xl flex items-center gap-2 text-[12px] font-semibold transition-all shadow-md ${
                                    isListening
                                        ? "bg-[linear-gradient(135deg,#ef4444,#dc2626)] text-white shadow-[0_0_20px_rgba(239,68,68,0.4)] animate-pulse"
                                        : "bg-[rgba(var(--fg-rgb),0.08)] hover:bg-[rgba(var(--fg-rgb),0.15)] text-[var(--text-primary)] border border-[var(--border-subtle)]"
                                }`}
                                title={isListening ? "Stop listening" : "Click to speak your question"}
                            >
                                {isListening ? <MicOff size={15} /> : <Mic size={15} className="text-[var(--accent-cyan)]" />}
                                <span>
                                    {isListening
                                        ? (language === "bn" ? "শুনছি… থামাতে চাপুন" : "Listening… tap to stop")
                                        : (language === "bn" ? "বলে প্রশ্ন করুন" : "Speak")}
                                </span>
                            </button>
                        ) : (
                            <span className="text-[11px] text-[var(--text-muted)]">
                                (Voice input works in Chrome, Edge and Safari)
                            </span>
                        )}
                    </div>

                    {micError && (
                        <p role="alert" className="text-[11.5px] px-3 py-2 rounded-xl bg-[rgba(239,68,68,0.08)] border border-[rgba(239,68,68,0.25)] text-[var(--accent-rose)]">
                            {micError}
                        </p>
                    )}

                    {/* Quick Preset Question Chips */}
                    <div>
                        <span className="text-[11px] text-[var(--text-muted)] block mb-1.5 font-medium">
                            {language === "bn" ? "অথবা একটি প্রশ্ন বেছে নিন:" : "Or choose a question:"}
                        </span>
                        <div className="flex items-center gap-2 flex-wrap">
                            {(QUICK_QUESTIONS[language] || QUICK_QUESTIONS.en).map((q, i) => (
                                <button
                                    key={i}
                                    type="button"
                                    onClick={() => {
                                        setQaQuestion(q.label);
                                        handleAskQuestion(q.label);
                                    }}
                                    disabled={isGenerating || isGeneratingAudio || isListening}
                                    className="px-3 py-1.5 rounded-xl bg-[var(--bg-secondary)] hover:bg-[rgba(var(--primary-rgb),0.12)] text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--accent-cyan)] border border-[var(--border-subtle)] hover:border-[rgba(var(--primary-rgb),0.3)] transition-all flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    <span>{q.icon}</span>
                                    <span>{q.label}</span>
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Question Input Box */}
                    <div className="flex gap-2">
                        <input
                            type="text"
                            value={qaQuestion}
                            onChange={(e) => setQaQuestion(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === "Enter" && !e.nativeEvent.isComposing && !isGenerating && !isGeneratingAudio) handleAskQuestion();
                            }}
                            aria-label="Question"
                            placeholder={
                                isListening
                                    ? (language === "bn" ? "শুনছি…" : "Listening…")
                                    : (language === "bn" ? "এই পানির ডেটা সম্পর্কে প্রশ্ন লিখুন বা বলুন…" : "Type or speak a question about this water data…")
                            }
                            className={`flex-1 px-4 py-2.5 rounded-xl bg-[var(--bg-primary)] border text-[13px] text-[var(--text-primary)] focus:outline-none transition-all ${
                                isListening
                                    ? "border-[var(--accent-rose)] shadow-[0_0_12px_rgba(239,68,68,0.2)]"
                                    : "border-[var(--border-subtle)] focus:border-[var(--accent-cyan)]"
                            }`}
                        />
                        <button
                            type="button"
                            onClick={() => handleAskQuestion()}
                            disabled={!qaQuestion.trim() || isGenerating || isGeneratingAudio}
                            className="btn-primary px-5 py-2.5 rounded-xl text-[12px] font-semibold flex items-center gap-2 disabled:opacity-40"
                        >
                            <Sparkles size={14} />
                            <span>{language === "bn" ? "জিজ্ঞাসা করুন" : "Ask"}</span>
                        </button>
                    </div>

                    {/* Spoken Answer Result Box */}
                    {qaAnswer && (
                        <div className="p-4 rounded-xl bg-[rgba(var(--primary-rgb),0.06)] border border-[rgba(var(--primary-rgb),0.25)] relative animate-fade-in">
                            <div className="flex items-center justify-between mb-2">
                                <span className="text-[11px] font-bold text-[var(--accent-cyan)] flex items-center gap-1.5 uppercase tracking-wider">
                                    <Volume2 size={13} /> {language === "bn" ? "উত্তর" : "Answer"}
                                </span>
                                <button
                                    type="button"
                                    onClick={handleCopy}
                                    className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-cyan)] flex items-center gap-1"
                                >
                                    {copied ? <Check size={12} className="text-[var(--accent-emerald)]" /> : <Copy size={12} />}
                                    <span>{copied ? "Copied" : "Copy"}</span>
                                </button>
                            </div>
                            <p className="text-[13px] leading-relaxed text-[var(--text-primary)]">
                                {qaAnswer}
                            </p>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
