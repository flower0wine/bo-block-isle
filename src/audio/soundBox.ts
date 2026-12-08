interface Tone {
  from: number;
  to?: number;
  duration: number;
  delay?: number;
  volume: number;
  type?: 'sine' | 'triangle';
  attack?: number;
}

const masterVolume = 0.58;
const silence = 0.0001;
const daisyChords = [
  [1046.50, 1318.51],
  [1174.66, 1479.98],
  [1318.51, 1661.22, 1975.53],
];

export class SoundBox {
  private context?: AudioContext;
  private master?: GainNode;
  private soundEnabled = true;

  get enabled(): boolean {
    return this.soundEnabled;
  }

  unlock(): void {
    if (!this.soundEnabled || typeof AudioContext === 'undefined') return;
    if (!this.context) {
      try {
        this.context = new AudioContext();
        this.master = this.context.createGain();
        this.master.gain.value = masterVolume;
        this.master.connect(this.context.destination);
      } catch {
        return;
      }
    }
    if (this.context.state !== 'running') {
      void this.context.resume().catch(() => {
        // A later user interaction can retry if the platform blocked playback.
      });
    }
  }

  setEnabled(enabled: boolean): void {
    this.soundEnabled = enabled;
    if (this.context && this.master) {
      this.master.gain.setTargetAtTime(enabled ? masterVolume : 0, this.context.currentTime, 0.008);
    }
  }

  playHop(): void {
    this.play([
      { from: 320, to: 480, duration: 0.065, volume: 0.16 },
      { from: 710, to: 640, duration: 0.034, volume: 0.036, type: 'triangle' },
    ]);
  }

  playPush(): void {
    this.play([{ from: 140, to: 110, duration: 0.095, volume: 0.23, type: 'triangle' }]);
  }

  playButton(active: boolean): void {
    const [first, second] = active ? [523, 784] : [659, 440];
    this.play([
      { from: first, duration: 0.072, volume: 0.13, type: 'triangle' },
      { from: second, delay: 0.035, duration: 0.096, volume: 0.092, type: 'triangle' },
    ]);
  }

  playBridge(): void {
    this.play([392, 494, 587].map((from, index) => ({
      from, delay: index * 0.06, duration: 0.12, volume: 0.115, type: 'triangle',
    })));
  }

  playWarp(): void {
    this.play([
      { from: 620, to: 220, duration: 0.17, volume: 0.17, attack: 0.021 },
      { from: 260, to: 740, delay: 0.17, duration: 0.19, volume: 0.15, attack: 0.022 },
      { from: 520, to: 1480, delay: 0.185, duration: 0.085, volume: 0.037, type: 'triangle' },
    ]);
  }

  playSpring(): void {
    this.play([
      { from: 245, to: 465, duration: 0.095, volume: 0.19, type: 'triangle' },
      { from: 510, to: 275, delay: 0.075, duration: 0.14, volume: 0.15 },
      { from: 365, to: 505, delay: 0.17, duration: 0.12, volume: 0.061 },
    ]);
  }

  playCrumble(): void {
    this.play([
      { from: 1510, to: 570, duration: 0.033, volume: 0.14, type: 'triangle', attack: 0.001 },
      { from: 2350, to: 1040, delay: 0.014, duration: 0.024, volume: 0.072, type: 'triangle', attack: 0.001 },
      { from: 1060, to: 390, delay: 0.041, duration: 0.047, volume: 0.093, type: 'triangle', attack: 0.002 },
    ]);
  }

  playSlide(): void {
    this.play([
      { from: 1320, to: 1450, duration: 0.24, volume: 0.078, attack: 0.022 },
      { from: 1760, duration: 0.21, delay: 0.04, volume: 0.063, attack: 0.014 },
      { from: 2217, duration: 0.25, delay: 0.085, volume: 0.048, attack: 0.015 },
    ]);
  }

  playRotate(): void {
    this.play([
      { from: 1430, to: 575, duration: 0.038, volume: 0.13, type: 'triangle', attack: 0.002 },
      { from: 1220, to: 490, duration: 0.036, delay: 0.058, volume: 0.11, type: 'triangle', attack: 0.002 },
      { from: 1040, to: 410, duration: 0.048, delay: 0.123, volume: 0.13, type: 'triangle', attack: 0.002 },
      { from: 245, to: 140, duration: 0.105, delay: 0.122, volume: 0.13 },
    ]);
  }

  playBump(): void {
    this.play([
      { from: 155, to: 72, duration: 0.105, volume: 0.20 },
      { from: 260, to: 118, duration: 0.047, volume: 0.068, type: 'triangle', attack: 0.003 },
    ]);
  }

  playDaisy(count: number): void {
    const pitches = daisyChords[Math.min(3, Math.max(1, Math.trunc(count))) - 1];
    if (!pitches) return;
    this.play(pitches.map((from, index) => ({
      from, delay: index * 0.032, duration: 0.38, volume: 0.085,
    })));
  }

  playBubblePop(): void {
    this.play([
      { from: 700, to: 1350, duration: 0.042, volume: 0.20, attack: 0.002 },
      { from: 350, duration: 0.025, volume: 0.057, attack: 0.002, type: 'triangle' },
    ]);
  }

  playWin(): void {
    const arpeggio = [523.25, 659.25, 783.99, 880, 1046.50];
    this.play([
      ...arpeggio.map((from, index) => ({ from, delay: index * 0.103, duration: 0.32, volume: 0.105 })),
      ...[523.25, 659.25, 783.99].map((from) => ({ from, delay: 0.51, duration: 0.70, volume: 0.045, attack: 0.022 })),
    ]);
  }

  playSwitch(): void {
    this.play([
      { from: 587.33, duration: 0.11, volume: 0.12, type: 'triangle' },
      { from: 880, delay: 0.067, duration: 0.15, volume: 0.10, type: 'triangle' },
    ]);
  }

  playGeyser(): void {
    this.play([
      { from: 143, to: 522, duration: 0.28, volume: 0.12, attack: 0.032 },
      { from: 282, to: 455, duration: 0.07, delay: 0.032, volume: 0.078 },
      { from: 470, to: 735, duration: 0.055, delay: 0.095, volume: 0.086 },
      { from: 695, to: 1020, duration: 0.048, delay: 0.151, volume: 0.093 },
      { from: 990, to: 1420, duration: 0.048, delay: 0.200, volume: 0.075 },
    ]);
  }

  playConveyor(): void {
    this.play([240, 225, 211, 196].map((from, index) => ({
      from, to: from * 0.67, delay: index * 0.044, duration: 0.06, volume: 0.13, type: 'triangle', attack: 0.003,
    })));
  }

  playDuck(): void {
    this.play([
      { from: 455, to: 268, duration: 0.115, volume: 0.16, type: 'triangle' },
      { from: 912, to: 547, duration: 0.081, volume: 0.060, type: 'triangle' },
      { from: 389, to: 204, duration: 0.068, delay: 0.067, volume: 0.092, type: 'triangle' },
    ]);
  }

  playMagnet(): void {
    this.play([
      { from: 210, to: 490, duration: 0.10, volume: 0.09, type: 'triangle', attack: 0.015 },
      { from: 1830, to: 520, duration: 0.044, delay: 0.087, volume: 0.14, type: 'triangle', attack: 0.002 },
      { from: 196, to: 92, duration: 0.09, delay: 0.087, volume: 0.13 },
    ]);
  }

  playIllusion(): void {
    this.play([392, 523.25, 659.25, 783.99, 1046.50, 1318.51].map((from, index) => ({
      from, delay: index * 0.039, duration: 0.39, volume: 0.074, type: index < 3 ? 'triangle' : 'sine',
    })));
  }

  playDoorbell(): void {
    this.play([
      { from: 659.25, duration: 0.25, volume: 0.17 },
      { from: 1648.13, duration: 0.14, volume: 0.047 },
      { from: 523.25, delay: 0.18, duration: 0.34, volume: 0.16 },
      { from: 1308.13, delay: 0.18, duration: 0.17, volume: 0.040 },
    ]);
  }

  playSticker(): void {
    this.play([987.77, 1318.51, 1567.98, 2093].map((from, index) => ({
      from, delay: index * 0.035, duration: 0.24, volume: 0.077,
    })));
  }

  playBlindBox(): void {
    this.play([
      { from: 330, to: 250, duration: 0.050, volume: 0.12, type: 'triangle' },
      { from: 440, to: 310, duration: 0.051, delay: 0.073, volume: 0.115, type: 'triangle' },
      { from: 550, to: 360, duration: 0.065, delay: 0.153, volume: 0.11, type: 'triangle' },
      ...[698.46, 880, 1046.50, 1396.91].map((from, index) => ({
        from, delay: 0.23 + index * 0.035, duration: 0.40, volume: 0.075,
      })),
    ]);
  }

  playTreeChime(): void {
    this.play([
      { from: 1318.51, duration: 0.33, volume: 0.10 },
      { from: 2217.46, delay: 0.035, duration: 0.22, volume: 0.058 },
      { from: 1760, delay: 0.090, duration: 0.26, volume: 0.064 },
    ]);
  }

  playCandyRain(): void {
    this.play([1174.66, 1567.98, 987.77, 1318.51, 880].map((from, index) => ({
      from, to: from * 0.84, delay: index * 0.038, duration: 0.09, volume: 0.071,
    })));
  }

  private play(tones: readonly Tone[]): void {
    const { context, master } = this;
    if (!this.soundEnabled || !context || !master || context.state === 'closed') return;
    const now = context.currentTime;
    for (const tone of tones) {
      const start = now + (tone.delay ?? 0);
      const end = start + tone.duration;
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.type = tone.type ?? 'sine';
      oscillator.frequency.setValueAtTime(tone.from, start);
      if (tone.to !== undefined) oscillator.frequency.exponentialRampToValueAtTime(tone.to, end);
      envelope.gain.setValueAtTime(silence, start);
      envelope.gain.exponentialRampToValueAtTime(tone.volume, start + (tone.attack ?? 0.004));
      envelope.gain.exponentialRampToValueAtTime(silence, end);
      oscillator.connect(envelope);
      envelope.connect(master);
      oscillator.onended = () => {
        oscillator.disconnect();
        envelope.disconnect();
      };
      oscillator.start(start);
      oscillator.stop(end + 0.005);
    }
  }
}
