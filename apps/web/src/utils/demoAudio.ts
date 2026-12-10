import { AudioEqState, EqPresetId, LyricsLine } from '../types/nas';

export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export const EQ_FREQ_LABELS = ['32', '64', '125', '250', '500', '1K', '2K', '4K', '8K', '16K'] as const;

export const EQ_PRESETS: Record<Exclude<EqPresetId, 'custom'>, { label: string; preampDb: number; bands: number[] }> = {
  flat: {
    label: 'Flat',
    preampDb: 0,
    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  bass_boost: {
    label: 'Bass Boost',
    preampDb: -1.5,
    bands: [6, 5, 3.5, 1.5, 0, 0, 0.5, 1, 1.5, 1],
  },
  studio_vocal: {
    label: 'Studio Vocal',
    preampDb: 0,
    bands: [-2, -1.5, -0.5, 1, 2.5, 3.5, 3, 1.5, 0.5, -0.5],
  },
  late_night: {
    label: 'Late Night',
    preampDb: -2,
    bands: [2.5, 2, 1, 0, -1, 0, 1, 2, 2.5, 1.5],
  },
};

export const DEFAULT_EQ_STATE: AudioEqState = {
  enabled: true,
  preset: 'flat',
  preampDb: 0,
  bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  crossfadeSeconds: 2,
};

export function parseLrcLyrics(raw?: string): LyricsLine[] {
  if (!raw || !raw.trim()) return [];
  const lines = raw.split(/\r?\n/);
  const parsed: LyricsLine[] = [];
  const tagRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

  for (const line of lines) {
    let match: RegExpExecArray | null;
    const timestamps: number[] = [];
    tagRegex.lastIndex = 0;
    while ((match = tagRegex.exec(line)) !== null) {
      const mins = parseInt(match[1], 10);
      const secs = parseInt(match[2], 10);
      const fracStr = match[3] || '0';
      const frac = parseInt(fracStr.padEnd(3, '0').slice(0, 3), 10) / 1000;
      timestamps.push(mins * 60 + secs + frac);
    }
    const text = line.replace(tagRegex, '').trim();
    if (timestamps.length > 0 && text) {
      timestamps.forEach((time) => parsed.push({ time, text }));
    }
  }

  return parsed.sort((a, b) => a.time - b.time);
}

const CHORD_PROGRESSIONS: number[][][] = [
  // 0: Nocturnal Ambient (D minor 9)
  [
    [146.83, 220.0, 261.63, 329.63],
    [130.81, 196.0, 246.94, 293.66],
    [116.54, 174.61, 220.0, 261.63],
    [130.81, 196.0, 220.0, 293.66],
  ],
  // 1: Warm Acoustic Solstice (G major 7)
  [
    [196.0, 246.94, 293.66, 369.99],
    [164.81, 246.94, 293.66, 329.63],
    [130.81, 196.0, 246.94, 329.63],
    [146.83, 220.0, 293.66, 369.99],
  ],
  // 2: Minimal Studio Synth (A minor 7)
  [
    [110.0, 164.81, 220.0, 261.63],
    [174.61, 220.0, 261.63, 329.63],
    [130.81, 196.0, 261.63, 329.63],
    [146.83, 196.0, 246.94, 293.66],
  ],
  // 3: Midnight Jazz Piano (F major 9)
  [
    [174.61, 220.0, 261.63, 329.63],
    [146.83, 220.0, 261.63, 349.23],
    [196.0, 233.08, 293.66, 349.23],
    [130.81, 196.0, 233.08, 329.63],
  ],
];

class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private inputBus: GainNode | null = null;
  private synthGain: GainNode | null = null;
  private preampNode: GainNode | null = null;
  private filters: BiquadFilterNode[] = [];
  private analyser: AnalyserNode | null = null;
  private masterGain: GainNode | null = null;
  private attachedElements = new WeakSet<HTMLAudioElement>();

  private stepTimer: number | null = null;
  private chordIndex = 0;
  private progressionIdx = 0;
  private volume = 0.75;
  private muted = false;
  private active = false;
  private eqState: AudioEqState = DEFAULT_EQ_STATE;

  private ensureGraph() {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.inputBus = this.ctx.createGain();
      this.inputBus.gain.value = 1;

      this.synthGain = this.ctx.createGain();
      this.synthGain.gain.value = 0.2;
      this.synthGain.connect(this.inputBus);

      this.preampNode = this.ctx.createGain();
      this.filters = EQ_FREQUENCIES.map((freq, idx) => {
        const f = this.ctx!.createBiquadFilter();
        f.type = idx === 0 ? 'lowshelf' : idx === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
        f.frequency.value = freq;
        f.Q.value = 1.4;
        f.gain.value = 0;
        return f;
      });

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.82;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;

      // Chain: inputBus -> preampNode -> 10 EQ filters -> analyser -> masterGain -> destination
      this.inputBus.connect(this.preampNode);
      let prev: AudioNode = this.preampNode;
      for (const filter of this.filters) {
        prev.connect(filter);
        prev = filter;
      }
      prev.connect(this.analyser);
      this.analyser.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.applyEqToNodes();
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private applyEqToNodes() {
    if (!this.ctx || !this.preampNode || this.filters.length === 0) return;
    const now = this.ctx.currentTime;
    const preampLinear = this.eqState.enabled ? Math.pow(10, this.eqState.preampDb / 20) : 1;
    this.preampNode.gain.setTargetAtTime(preampLinear, now, 0.03);

    this.filters.forEach((filter, idx) => {
      const targetGain = this.eqState.enabled ? this.eqState.bands[idx] ?? 0 : 0;
      filter.gain.setTargetAtTime(targetGain, now, 0.03);
    });
  }

  setEqState(next: AudioEqState) {
    this.eqState = next;
    this.applyEqToNodes();
  }

  attachMediaElement(el: HTMLAudioElement) {
    try {
      this.ensureGraph();
      if (!this.ctx || !this.inputBus || this.attachedElements.has(el)) return;
      const source = this.ctx.createMediaElementSource(el);
      source.connect(this.inputBus);
      this.attachedElements.add(el);
    } catch {
      // Fall back to direct HTML5 playback if cross-origin or already attached
    }
  }

  triggerCrossfade(seconds: number) {
    if (!this.ctx || !this.masterGain || this.muted || seconds <= 0) return;
    const now = this.ctx.currentTime;
    const rampDur = Math.min(3.5, Math.max(0.25, seconds * 0.45));
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(Math.max(0.01, this.volume * 0.12), now);
    this.masterGain.gain.linearRampToValueAtTime(this.volume, now + rampDur);
  }

  private playChord() {
    if (!this.ctx || !this.synthGain || !this.active) return;
    const progression = CHORD_PROGRESSIONS[this.progressionIdx % CHORD_PROGRESSIONS.length];
    const chord = progression[this.chordIndex % progression.length];
    this.chordIndex = (this.chordIndex + 1) % progression.length;

    const now = this.ctx.currentTime;
    chord.forEach((freq, idx) => {
      if (!this.ctx || !this.synthGain) return;
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const env = this.ctx.createGain();

      osc.type = idx === 0 ? 'triangle' : idx === 3 ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(freq, now);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(idx === 3 ? 950 : 1400, now);

      const peak = idx === 3 ? 0.14 / chord.length : 0.32 / chord.length;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.exponentialRampToValueAtTime(peak, now + 0.35 + idx * 0.08);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 2.55);

      osc.connect(filter);
      filter.connect(env);
      env.connect(this.synthGain);

      osc.start(now + idx * 0.06);
      osc.stop(now + 2.65);
    });
  }

  start(synthKey = 0, crossfadeSeconds = 0) {
    this.stop();
    try {
      this.ensureGraph();
      this.progressionIdx = synthKey;
      this.chordIndex = 0;
      this.active = true;
      if (crossfadeSeconds > 0) {
        this.triggerCrossfade(crossfadeSeconds);
      }
      this.playChord();
      this.stepTimer = window.setInterval(() => this.playChord(), 2400);
    } catch {
      // Ignore autoplay blocks
    }
  }

  stop() {
    this.active = false;
    if (this.stepTimer !== null) {
      window.clearInterval(this.stepTimer);
      this.stepTimer = null;
    }
  }

  setVolume(vol: number, muted: boolean) {
    this.volume = vol;
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : vol, this.ctx.currentTime, 0.04);
    }
  }

  getFrequencyData(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser) return false;
    this.analyser.getByteFrequencyData(target);
    return true;
  }

  getBinCount(): number {
    return this.analyser ? this.analyser.frequencyBinCount : 64;
  }
}

export const demoAudioEngine = new StudioAudioEngine();
