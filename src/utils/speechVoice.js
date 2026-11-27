/**
 * AquaSense Voice Player Engine
 * Plays Gemini neural audio when available, and falls back to the browser's
 * Web Speech API, spoken sentence by sentence with short pauses in between.
 * Supports English ("en") and Bangla ("bn").
 */

const MIN_RATE = 0.5;
const MAX_RATE = 2.0;
const SENTENCE_PAUSE_MS = 300;

// Preferred natural FEMALE voices, best first (Edge "Online (Natural)" voices are the most human).
const PREFERRED_VOICE_NAMES = {
    en: [
        "Aria Online (Natural)", "Jenny Online (Natural)", "Ava Online (Natural)", "Emma Online (Natural)", "Michelle Online (Natural)",
        "Sonia Online (Natural)", "Libby Online (Natural)", "Google US English", "Google UK English Female",
        "Ava (Premium)", "Ava (Enhanced)", "Zoe (Premium)", "Samantha (Enhanced)", "Allison", "Samantha", "Ava", "Susan", "Zira", "Serena", "Karen", "Moira", "Tessa",
    ],
    bn: ["Nabanita Online (Natural)", "Tanishaa Online (Natural)", "Google বাংলা", "Female"],
};
// Never pick these (male voices) when a female voice is wanted.
const MALE_VOICE_HINTS = /\b(male\b(?!.*female)|guy|daniel|oliver|fred|alex|aaron|arthur|rishi|tom|david|mark|george|james|ryan|brian|eric|roger|christopher|andrew|steffan|pradeep|bashkar|google uk english male)\b/i;

/**
 * Rewrites text so speech engines pronounce it like a person would:
 * abbreviations, units, decimals and file-name style tokens.
 */
export function toSpokenText(text, lang = "en") {
    if (!text) return "";
    let t = String(text);
    if (lang === "bn") {
        t = t
            .replace(/\bWHO\b/g, "ডব্লিউএইচও")
            .replace(/\bKEBS\b/g, "কেবস")
            .replace(/\bpH\b/gi, "পিএইচ")
            .replace(/\bTDS\b/g, "টিডিএস")
            .replace(/\bNTU\b/g, "এনটিইউ")
            .replace(/\bppm\b/gi, "পিপিএম")
            .replace(/°\s?C\b/g, " ডিগ্রি সেলসিয়াস")
            .replace(/%/g, " শতাংশ")
            // ৬.৮৪ → ৬ দশমিক ৮৪ (Bangla or Latin digits)
            .replace(/([০-৯0-9])[.]([০-৯0-9])/g, "$1 দশমিক $2")
            .replace(/[_-]+/g, " ");
    } else {
        t = t
            .replace(/\bWHO\b/g, "W.H.O.")
            .replace(/\bKEBS\b/g, "Kebs")
            .replace(/\bpH\b/g, "P H")
            .replace(/\bTDS\b/g, "T D S")
            .replace(/\bNTU\b/g, "N T U")
            .replace(/\bppm\b/gi, "parts per million")
            .replace(/°\s?C\b/g, " degrees Celsius")
            .replace(/(\w)[_]+(\w)/g, "$1 $2");
    }
    return t.replace(/\s+/g, " ").trim();
}

export const SPEECH_LANG_CODES = {
    en: "en-US",
    bn: "bn-BD",
};

function clampRate(rate) {
    const r = Number(rate);
    if (!Number.isFinite(r) || r <= 0) return 1.0;
    return Math.min(MAX_RATE, Math.max(MIN_RATE, r));
}

class SpeechVoiceManager {
    constructor() {
        this.synth = typeof window !== "undefined" ? window.speechSynthesis : null;
        this.voices = [];
        this.currentUtterance = null;
        this.currentAudio = null;
        this.isPlaying = false;
        this.isPausedState = false;
        this.callbacks = {};
        this.options = { rate: 1.0, pitch: 1.0, voiceIndex: null, volume: 1.0, lang: "en" };
        this.volume = 1.0;
        this.playbackRate = 1.0;
        this.currentTime = 0;
        this.duration = 0;
        this.sentenceQueue = [];
        this.activeSentenceIndex = 0;
        this.sentencePauseTimeout = null;
        // Incremented every time an utterance is (re)started, so callbacks
        // from cancelled utterances can be ignored.
        this.utteranceToken = 0;
        this.volumeRestartTimeout = null;
        this._initVoices();
    }

    /**
     * Broadcasts playback changes so every control (main card, floating assistant)
     * shows the same state, no matter which one started or paused the audio.
     * state: "playing" | "paused" | "stopped" | "ended"
     */
    _emit(state) {
        if (typeof window === "undefined") return;
        window.dispatchEvent(new CustomEvent("aquasense:voice-state", { detail: state }));
    }

    _initVoices() {
        if (!this.synth) return;
        const load = () => {
            try {
                this.voices = this.synth.getVoices() || [];
            } catch {
                this.voices = [];
            }
        };
        load();
        if (typeof window !== "undefined" && window.speechSynthesis) {
            window.speechSynthesis.onvoiceschanged = load;
        }
    }

    getVoices() {
        if (!this.synth) return [];
        if (!this.voices || this.voices.length === 0) {
            try {
                this.voices = this.synth.getVoices() || [];
            } catch {
                this.voices = [];
            }
        }
        return this.voices;
    }

    /** Returns true if the browser has at least one installed voice for the language. */
    hasVoiceFor(lang = "en") {
        const prefix = lang === "bn" ? "bn" : "en";
        return this.getVoices().some(v => v.lang && v.lang.toLowerCase().startsWith(prefix));
    }

    getPreferredVoice(lang = "en", index = null) {
        const voices = this.getVoices();
        if (index !== null && voices[index]) return voices[index];
        if (!voices || voices.length === 0) return null;

        const prefix = lang === "bn" ? "bn" : "en";
        const matching = voices.filter(v => v.lang && v.lang.toLowerCase().replace("_", "-").startsWith(prefix));
        // No voice for this language: never let another language's voice read it (that sounds garbled).
        if (matching.length === 0) return null;

        for (const name of PREFERRED_VOICE_NAMES[prefix]) {
            const found = matching.find(v => v.name.includes(name) && !MALE_VOICE_HINTS.test(v.name));
            if (found) return found;
        }
        const notMale = matching.filter(v => !MALE_VOICE_HINTS.test(v.name));
        const pool = notMale.length ? notMale : matching;
        // Prefer Bangladesh Bangla over Indian Bangla, and US English otherwise.
        const regional = pool.find(v => v.lang.toLowerCase().replace("_", "-") === (prefix === "bn" ? "bn-bd" : "en-us"));
        return regional || pool[0];
    }

    cleanText(text) {
        if (!text) return "";
        return text
            .replace(/[*_#`~[\]]/g, "")
            .replace(/\s+/g, " ")
            .trim();
    }

    /**
     * Splits text into sentences. Handles English (. ! ?) and Bangla (।) endings.
     * A period only ends a sentence when followed by a space, so decimals like "7.2" stay intact.
     */
    splitIntoSentences(text) {
        const cleaned = this.cleanText(text);
        if (!cleaned) return [];
        return cleaned.split(/(?<=[.!?।])\s+/).map(s => s.trim()).filter(Boolean);
    }

    /**
     * Plays neural AI WAV audio data URL with full timeline tracking.
     */
    playNeuralAudio(audioDataUrl, { onStart, onEnd, onError, onTimeUpdate, onSentenceChange, rate = 1.0, volume = 1.0, sentenceCount = 3 } = {}) {
        this.stop();

        this.callbacks = { onStart, onEnd, onError, onTimeUpdate, onSentenceChange };
        this.playbackRate = clampRate(rate);
        this.volume = volume !== undefined ? volume : 1.0;
        this.isPlaying = true;
        this.isPausedState = false;
        this.currentTime = 0;
        this.duration = 0;

        try {
            const audio = new Audio(audioDataUrl);
            this.currentAudio = audio;
            audio.preservesPitch = true;
            audio.defaultPlaybackRate = this.playbackRate;
            audio.playbackRate = this.playbackRate;
            audio.volume = Math.max(0, Math.min(1, this.volume));

            audio.onloadedmetadata = () => {
                // Some browsers reset playbackRate when metadata loads.
                audio.playbackRate = this.playbackRate;
                this.duration = audio.duration || 0;
                this.callbacks.onTimeUpdate?.({ currentTime: 0, duration: this.duration, percent: 0 });
            };

            audio.ontimeupdate = () => {
                this.currentTime = audio.currentTime || 0;
                this.duration = audio.duration || this.duration || 0;
                const percent = this.duration > 0 ? (this.currentTime / this.duration) * 100 : 0;
                this.callbacks.onTimeUpdate?.({ currentTime: this.currentTime, duration: this.duration, percent });

                if (this.callbacks.onSentenceChange && this.duration > 0) {
                    const count = Math.max(1, sentenceCount);
                    const idx = Math.min(count - 1, Math.floor((this.currentTime / this.duration) * count));
                    this.callbacks.onSentenceChange(idx);
                }
            };

            audio.onplay = () => {
                this.isPlaying = true;
                this.isPausedState = false;
                this.callbacks.onStart?.();
                this._emit("playing");
            };

            audio.onended = () => {
                this.isPlaying = false;
                this.isPausedState = false;
                this.currentTime = this.duration;
                this.callbacks.onTimeUpdate?.({ currentTime: this.duration, duration: this.duration, percent: 100 });
                this.callbacks.onSentenceChange?.(-1);
                this.currentAudio = null;
                this.callbacks.onEnd?.();
                this._emit("ended");
            };

            audio.onerror = (e) => {
                console.warn("Neural audio playback error, falling back:", e);
                const cb = this.callbacks.onError;
                this.stop();
                cb?.(e);
            };

            const playPromise = audio.play();
            if (playPromise !== undefined) {
                playPromise.catch((err) => {
                    console.warn("Audio playback blocked by browser policy:", err);
                    const cb = this.callbacks.onError;
                    this.stop();
                    cb?.(err);
                });
            }
        } catch (err) {
            console.error("Neural audio instantiation failed:", err);
            this.stop();
            onError?.(err);
        }
    }

    /**
     * Browser speech synthesis, spoken sentence by sentence.
     * `rate` is used as-is (1.0 = normal speed), so each speed button sounds different.
     */
    speak(text, { onStart, onEnd, onError, onTimeUpdate, onSentenceChange, rate = 1.0, pitch = 1.0, voiceIndex = null, volume = 1.0, lang = "en" } = {}) {
        if (!this.synth) {
            console.warn("Speech synthesis not supported in this browser.");
            onError?.(new Error("Speech synthesis not supported."));
            return;
        }

        const cleaned = this.cleanText(text);
        if (!cleaned) {
            onEnd?.();
            return;
        }

        if (!this.getPreferredVoice(lang || "en", voiceIndex)) {
            // e.g. Bangla on a computer with no Bangla voice installed.
            const err = new Error(lang === "bn" ? "No Bangla voice is installed on this device." : "No voice is installed for this language.");
            err.code = "no-voice";
            if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("aquasense:voice-unavailable", { detail: { lang } }));
            onError?.(err);
            return;
        }

        this.stop();

        const sentences = this.splitIntoSentences(cleaned);
        if (sentences.length === 0) {
            onEnd?.();
            return;
        }

        this.callbacks = { onStart, onEnd, onError, onTimeUpdate, onSentenceChange };
        this.sentenceQueue = sentences;
        this.activeSentenceIndex = 0;
        this.playbackRate = clampRate(rate);
        this.options = { rate: this.playbackRate, pitch: pitch || 1.0, voiceIndex, volume: volume ?? 1.0, lang: lang || "en" };
        this.volume = this.options.volume;
        this.isPlaying = true;
        this.isPausedState = false;

        this._recalculateDuration();
        this.currentTime = 0;

        try {
            this.synth.cancel();
            this.callbacks.onStart?.();
            this._emit("playing");
            this._speakNextSentence();
        } catch (err) {
            console.error("Speech trigger failed:", err);
            this.stop();
            onError?.(err);
        }
    }

    _recalculateDuration() {
        const words = this.sentenceQueue.join(" ").split(/\s+/).length;
        // ~150 words per minute at 1.0x for both languages.
        this.duration = Math.max(3, (words / (150 * this.playbackRate)) * 60);
    }

    _speakNextSentence() {
        if (!this.isPlaying || this.isPausedState) return;

        if (this.activeSentenceIndex >= this.sentenceQueue.length) {
            this.isPlaying = false;
            this.isPausedState = false;
            this.currentTime = this.duration;
            this.callbacks.onTimeUpdate?.({ currentTime: this.duration, duration: this.duration, percent: 100 });
            this.callbacks.onSentenceChange?.(-1);
            this.currentUtterance = null;
            this.callbacks.onEnd?.();
            this._emit("ended");
            return;
        }

        const token = ++this.utteranceToken;
        const sentenceText = this.sentenceQueue[this.activeSentenceIndex];
        const utterance = new SpeechSynthesisUtterance(toSpokenText(sentenceText, this.options.lang));
        this.currentUtterance = utterance;

        utterance.lang = SPEECH_LANG_CODES[this.options.lang] || "en-US";
        utterance.rate = this.playbackRate;
        utterance.pitch = this.options.pitch;
        utterance.volume = Math.max(0, Math.min(1, this.volume));

        const voice = this.getPreferredVoice(this.options.lang, this.options.voiceIndex);
        if (voice) utterance.voice = voice;

        this.callbacks.onSentenceChange?.(this.activeSentenceIndex);

        const progressPercent = (this.activeSentenceIndex / this.sentenceQueue.length) * 100;
        this.currentTime = (progressPercent / 100) * this.duration;
        this.callbacks.onTimeUpdate?.({ currentTime: this.currentTime, duration: this.duration, percent: progressPercent });

        utterance.onend = () => {
            if (token !== this.utteranceToken) return; // cancelled / restarted
            this.activeSentenceIndex++;
            this.sentencePauseTimeout = setTimeout(() => this._speakNextSentence(), SENTENCE_PAUSE_MS);
        };

        utterance.onerror = (e) => {
            if (token !== this.utteranceToken) return;
            if (e.error === "interrupted" || e.error === "canceled") return;
            console.warn("Speech synthesis utterance error:", e);
            this.activeSentenceIndex++;
            this._speakNextSentence();
        };

        if (this.synth.paused) this.synth.resume();
        this.synth.speak(utterance);

        setTimeout(() => {
            if (this.synth && this.synth.paused && !this.isPausedState) this.synth.resume();
        }, 80);
    }

    /** Cancels the sentence being spoken and speaks it again from the start (used for live speed changes and skipping). */
    _restartCurrentSentence() {
        if (this.sentencePauseTimeout) {
            clearTimeout(this.sentencePauseTimeout);
            this.sentencePauseTimeout = null;
        }
        this.utteranceToken++; // invalidate callbacks of the current utterance
        try { this.synth.cancel(); } catch { /* ignore */ }
        this.currentUtterance = null;
        if (!this.isPausedState) {
            // Small delay: Chrome can drop a speak() issued in the same tick as cancel().
            this.sentencePauseTimeout = setTimeout(() => this._speakNextSentence(), 60);
        }
    }

    pause() {
        this.isPausedState = true;
        if (this.sentencePauseTimeout) {
            clearTimeout(this.sentencePauseTimeout);
            this.sentencePauseTimeout = null;
        }
        if (this.currentAudio) {
            try { this.currentAudio.pause(); } catch { /* ignore */ }
        }
        if (this.synth && this.synth.speaking) {
            try { this.synth.pause(); } catch { /* ignore */ }
        }
        if (this.isPlaying) this._emit("paused");
    }

    resume() {
        if (!this.isPlaying) return;
        this.isPausedState = false;
        this._emit("playing");
        if (this.currentAudio) {
            try { this.currentAudio.play(); } catch { /* ignore */ }
        } else if (this.synth) {
            try {
                if (this.synth.paused && this.currentUtterance) {
                    this.synth.resume();
                } else if (this.sentenceQueue.length > 0) {
                    this._speakNextSentence();
                }
            } catch { /* ignore */ }
        }
    }

    stop() {
        const wasActive = this.isPlaying;
        if (this.sentencePauseTimeout) {
            clearTimeout(this.sentencePauseTimeout);
            this.sentencePauseTimeout = null;
        }
        if (this.volumeRestartTimeout) {
            clearTimeout(this.volumeRestartTimeout);
            this.volumeRestartTimeout = null;
        }
        this.utteranceToken++;
        this.isPlaying = false;
        this.isPausedState = false;
        this.currentTime = 0;
        this.sentenceQueue = [];
        this.activeSentenceIndex = 0;

        if (this.currentAudio) {
            try {
                this.currentAudio.pause();
                this.currentAudio.currentTime = 0;
            } catch { /* ignore */ }
            this.currentAudio = null;
        }
        if (this.synth) {
            try { this.synth.cancel(); } catch { /* ignore */ }
            this.currentUtterance = null;
        }
        if (wasActive) this._emit("stopped");
    }

    seek(seconds) {
        const target = Math.max(0, Math.min(this.duration, seconds));
        if (this.currentAudio) {
            this.currentTime = target;
            try { this.currentAudio.currentTime = target; } catch { /* ignore */ }
            return;
        }
        // Browser speech cannot seek inside a sentence, so jump to the sentence at that point.
        if (this.sentenceQueue.length > 0 && this.duration > 0 && this.isPlaying) {
            const idx = Math.min(
                this.sentenceQueue.length - 1,
                Math.floor((target / this.duration) * this.sentenceQueue.length)
            );
            this.activeSentenceIndex = idx;
            this.currentTime = target;
            this._restartCurrentSentence();
        }
    }

    seekPercent(percent) {
        if (this.duration > 0) this.seek((percent / 100) * this.duration);
    }

    skip(deltaSeconds) {
        if (!this.currentAudio && this.sentenceQueue.length > 0 && this.isPlaying) {
            // For browser speech, skip one sentence back/forward.
            const next = this.activeSentenceIndex + (deltaSeconds > 0 ? 1 : -1);
            if (next >= this.sentenceQueue.length) {
                const { onSentenceChange, onEnd } = this.callbacks;
                this.stop();
                onSentenceChange?.(-1);
                onEnd?.();
                return;
            }
            this.activeSentenceIndex = Math.max(0, next);
            this._restartCurrentSentence();
            return;
        }
        this.seek(this.currentTime + deltaSeconds);
    }

    /**
     * Changes volume. Neural audio updates instantly. Browser speech cannot change volume
     * mid-sentence, so the current sentence is restarted at the new volume
     * (immediately for mute/unmute, after a short pause while a slider is being dragged).
     */
    setVolume(volume, { immediate = false } = {}) {
        const prev = this.volume;
        this.volume = Math.max(0, Math.min(1, Number(volume) || 0));
        this.options.volume = this.volume;
        if (this.currentAudio) {
            this.currentAudio.volume = this.volume;
            return;
        }
        if (!this.synth || !this.isPlaying || this.sentenceQueue.length === 0 || prev === this.volume) return;

        if (this.volumeRestartTimeout) clearTimeout(this.volumeRestartTimeout);
        const restart = () => {
            this.volumeRestartTimeout = null;
            if (this.isPlaying) this._restartCurrentSentence();
        };
        if (immediate) restart();
        else this.volumeRestartTimeout = setTimeout(restart, 250);
    }

    /** Changes speed immediately, for both neural audio and browser speech. */
    setPlaybackRate(rate) {
        this.playbackRate = clampRate(rate);
        this.options.rate = this.playbackRate;

        if (this.currentAudio) {
            this.currentAudio.defaultPlaybackRate = this.playbackRate;
            this.currentAudio.playbackRate = this.playbackRate;
            return;
        }

        if (this.synth && this.isPlaying && this.sentenceQueue.length > 0) {
            this._recalculateDuration();
            // An utterance's rate is fixed once speaking, so restart the current sentence at the new speed.
            // (If paused, it restarts at the new speed when playback resumes.)
            this._restartCurrentSentence();
        }
    }

    isSpeaking() {
        return this.isPlaying && !this.isPausedState;
    }

    isPaused() {
        return this.isPausedState;
    }
}

export const speechVoice = new SpeechVoiceManager();
