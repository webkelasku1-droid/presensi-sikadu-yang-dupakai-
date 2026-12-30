import type { SoundConfig } from '../types.ts';

const SOUND_CONFIG_KEY = 'smpn1ngawen_sound_config';

export function loadSoundConfig(): SoundConfig {
  try {
    const raw = localStorage.getItem(SOUND_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SoundConfig>;
      return {
        speechEnabled: parsed.speechEnabled !== false,
        beepEnabled: parsed.beepEnabled !== false,
      };
    }
  } catch {
    // ignore storage errors
  }
  return { speechEnabled: true, beepEnabled: true };
}

export function saveSoundConfig(config: SoundConfig): void {
  try {
    localStorage.setItem(SOUND_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // ignore storage errors
  }
}

export function playBeep(isSuccess: boolean, enabled: boolean): void {
  if (!enabled) return;
  try {
    const AudioContextCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) return;

    const audioCtx = new AudioContextCtor();
    const oscillator = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();

    oscillator.type = isSuccess ? 'sine' : 'sawtooth';
    oscillator.frequency.setValueAtTime(isSuccess ? 880 : 300, audioCtx.currentTime);

    gainNode.gain.setValueAtTime(0.15, audioCtx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.3);

    oscillator.connect(gainNode);
    gainNode.connect(audioCtx.destination);

    oscillator.start();
    oscillator.stop(audioCtx.currentTime + 0.3);
  } catch {
    // ignore audio playback restrictions
  }
}

export function speakText(text: string, enabled: boolean): void {
  if (!enabled) return;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'id-ID';
      utterance.rate = 1.0;
      utterance.pitch = 1.0;
      window.speechSynthesis.speak(utterance);
    } catch {
      // ignore speech synthesis errors
    }
  }
}
