type Note = { freq: number; at: number; dur: number; type?: OscillatorType };

let audioCtx: AudioContext | null = null;

// The alert tones staff can pick on their own device (the admin bell, the POS and the captain app).
export const NOTIFICATION_TONES: { id: string; label: string; notes: Note[] }[] = [
  {
    id: "bell",
    label: "Bell",
    notes: [
      { freq: 988, at: 0, dur: 0.9 },
      { freq: 1480, at: 0, dur: 0.9 },
    ],
  },
  {
    id: "chime",
    label: "Chime",
    notes: [
      { freq: 784, at: 0, dur: 0.4 },
      { freq: 988, at: 0.16, dur: 0.4 },
      { freq: 1319, at: 0.32, dur: 0.7 },
    ],
  },
  { id: "ding", label: "Ding", notes: [{ freq: 1047, at: 0, dur: 0.6 }] },
  {
    id: "doorbell",
    label: "Doorbell",
    notes: [
      { freq: 660, at: 0, dur: 0.5 },
      { freq: 523, at: 0.35, dur: 0.7 },
    ],
  },
  {
    id: "marimba",
    label: "Marimba",
    notes: [
      { freq: 523, at: 0, dur: 0.35, type: "triangle" },
      { freq: 659, at: 0.12, dur: 0.35, type: "triangle" },
      { freq: 784, at: 0.24, dur: 0.5, type: "triangle" },
    ],
  },
  {
    id: "beep",
    label: "Beep",
    notes: [
      { freq: 880, at: 0, dur: 0.12, type: "square" },
      { freq: 880, at: 0.2, dur: 0.12, type: "square" },
    ],
  },
];

export function playTone(toneId: string, volume: number) {
  if (volume <= 0) return; // muted
  const tone = NOTIFICATION_TONES.find((t) => t.id === toneId) ?? NOTIFICATION_TONES[0];
  try {
    if (!audioCtx) audioCtx = new AudioContext();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const now = audioCtx.currentTime;

    tone.notes.forEach((note) => {
      const start = now + note.at;
      const end = start + note.dur;
      const gain = audioCtx!.createGain();
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(volume, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      gain.connect(audioCtx!.destination);

      const osc = audioCtx!.createOscillator();
      osc.type = note.type ?? "sine";
      osc.frequency.value = note.freq;
      osc.connect(gain);
      osc.start(start);
      osc.stop(end);
    });
  } catch {
    // Web Audio unavailable/blocked - the toast still shows visually either way.
  }
}

/**
 * Browsers keep sound off until the person has touched the page once. Call this from the first tap or key press so
 * the first alert after that is heard (a screen that is only watched, never touched, stays silent).
 */
export function unlockAudio() {
  try {
    if (!audioCtx) audioCtx = new AudioContext();
    if (audioCtx.state === "suspended") void audioCtx.resume();
  } catch {
    // No Web Audio: alerts stay visual.
  }
}

/** A short buzz on phones that can vibrate. */
export function buzz() {
  try {
    navigator.vibrate?.([180, 80, 180]);
  } catch {
    // Not supported.
  }
}
