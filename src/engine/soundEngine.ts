import { clamp } from './presets';

/**
 * 100% procedural Web Audio atmospheric flight, rain, and rolling thunder synthesizer.
 * Zero external audio files — synthesized with filtered white noise and shaped envelopes.
 */
export class CloudSoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private masterGain: GainNode | null = null;
  private windLowFilter: BiquadFilterNode | null = null;
  private windLowGain: GainNode | null = null;
  private windAirFilter: BiquadFilterNode | null = null;
  private windAirGain: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private sources: AudioBufferSourceNode[] = [];
  private enabled = false;
  private thunderTimers: number[] = [];

  public isEnabled(): boolean {
    return this.enabled;
  }

  public async setEnabled(on: boolean): Promise<boolean> {
    this.enabled = on;
    if (!on) {
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
      }
      this.clearThunderTimers();
      return false;
    }

    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return false;
      this.ctx = new AudioCtx();
      this.buildGraph();
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(0.65, this.ctx.currentTime, 0.25);
    }
    return true;
  }

  private buildGraph() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const sr = ctx.sampleRate;

    // 10-second loopable white noise buffer
    const len = Math.floor(sr * 10);
    const buf = ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;

    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    this.masterGain = master;

    // 1. Deep aerodynamic wind rumble
    const sLow = ctx.createBufferSource();
    sLow.buffer = buf;
    sLow.loop = true;
    const fLow = ctx.createBiquadFilter();
    fLow.type = 'lowpass';
    fLow.frequency.value = 160;
    fLow.Q.value = 0.8;
    const gLow = ctx.createGain();
    gLow.gain.value = 0.22;
    sLow.connect(fLow);
    fLow.connect(gLow);
    gLow.connect(master);
    sLow.start(0, Math.random() * 5);
    this.windLowFilter = fLow;
    this.windLowGain = gLow;

    // 2. High-altitude wind rush
    const sAir = ctx.createBufferSource();
    sAir.buffer = buf;
    sAir.loop = true;
    sAir.playbackRate.value = 0.96;
    const fAir = ctx.createBiquadFilter();
    fAir.type = 'bandpass';
    fAir.frequency.value = 540;
    fAir.Q.value = 0.7;
    const gAir = ctx.createGain();
    gAir.gain.value = 0.08;
    sAir.connect(fAir);
    fAir.connect(gAir);
    gAir.connect(master);
    sAir.start(0, Math.random() * 5);
    this.windAirFilter = fAir;
    this.windAirGain = gAir;

    // 3. Storm rain / mist hiss
    const sRain = ctx.createBufferSource();
    sRain.buffer = buf;
    sRain.loop = true;
    sRain.playbackRate.value = 1.04;
    const fRain = ctx.createBiquadFilter();
    fRain.type = 'bandpass';
    fRain.frequency.value = 2100;
    fRain.Q.value = 0.55;
    const gRain = ctx.createGain();
    gRain.gain.value = 0.0;
    sRain.connect(fRain);
    fRain.connect(gRain);
    gRain.connect(master);
    sRain.start(0, Math.random() * 5);
    this.rainFilter = fRain;
    this.rainGain = gRain;

    this.sources = [sLow, sAir, sRain];
  }

  public updateAmbience(
    speedKmh: number,
    altM: number,
    storm: number,
    overcast: number,
    cloudPierce = 0,
  ) {
    if (!this.enabled || !this.ctx || !this.windLowFilter || !this.windLowGain || !this.windAirFilter || !this.windAirGain || !this.rainGain) {
      return;
    }
    const now = this.ctx.currentTime;
    const spd01 = clamp(speedKmh / 1400, 0, 1);
    const altThin = clamp(1 - altM / 18000, 0.25, 1);
    const pierce = clamp(cloudPierce, 0, 1);

    this.windLowFilter.frequency.setTargetAtTime(110 + spd01 * 180 + storm * 90 + pierce * 55, now, 0.18);
    this.windLowGain.gain.setTargetAtTime((0.14 + spd01 * 0.24 + storm * 0.14 + pierce * 0.08) * altThin, now, 0.18);

    this.windAirFilter.frequency.setTargetAtTime(360 + spd01 * 880 + storm * 240 + pierce * 320, now, 0.18);
    this.windAirGain.gain.setTargetAtTime(0.04 + spd01 * 0.14 + storm * 0.06 + pierce * 0.09, now, 0.18);

    const rainLvl = clamp(overcast * 0.04 + storm * 0.14 + pierce * 0.075, 0, 0.22) * altThin;
    this.rainGain.gain.setTargetAtTime(rainLvl, now, 0.25);
    if (this.rainFilter) {
      this.rainFilter.frequency.setTargetAtTime(1600 + storm * 1100 - pierce * 380, now, 0.25);
    }
  }

  public triggerThunder(distanceM: number, intensity: number) {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    // Speed of sound delay clamped to a gratifying 0.18s..1.4s for interactive responsiveness
    const delayMs = clamp((distanceM / 343) * 140, 180, 1400);
    const timer = window.setTimeout(() => {
      this.playThunderRoll(distanceM, intensity);
    }, delayMs);
    this.thunderTimers.push(timer);
  }

  private playThunderRoll(distanceM: number, intensity: number) {
    if (!this.enabled || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const prox = clamp(1 - distanceM / 18000, 0.25, 1);

    // 1. Sharp crack (close lightning)
    const crack = ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const cFilter = ctx.createBiquadFilter();
    cFilter.type = 'bandpass';
    cFilter.frequency.setValueAtTime(650 + prox * 1200, now);
    cFilter.frequency.exponentialRampToValueAtTime(110, now + 0.65);
    const cGain = ctx.createGain();
    cGain.gain.setValueAtTime(0.001, now);
    cGain.gain.linearRampToValueAtTime(0.55 * prox * intensity, now + 0.025);
    cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
    crack.connect(cFilter);
    cFilter.connect(cGain);
    cGain.connect(this.masterGain);
    crack.start(now, Math.random() * 4);
    crack.stop(now + 1.0);

    // 2. Deep rolling rumble (echoing across clouds)
    const rumble = ctx.createBufferSource();
    rumble.buffer = this.noiseBuffer;
    const rFilter = ctx.createBiquadFilter();
    rFilter.type = 'lowpass';
    rFilter.frequency.setValueAtTime(150 + prox * 120, now);
    rFilter.frequency.exponentialRampToValueAtTime(48, now + 3.6);
    const rGain = ctx.createGain();
    rGain.gain.setValueAtTime(0.001, now);
    rGain.gain.linearRampToValueAtTime(0.72 * prox * intensity, now + 0.22);
    rGain.gain.linearRampToValueAtTime(0.42 * prox * intensity, now + 1.1);
    rGain.gain.linearRampToValueAtTime(0.56 * prox * intensity, now + 1.55);
    rGain.gain.exponentialRampToValueAtTime(0.001, now + 4.0);
    rumble.connect(rFilter);
    rFilter.connect(rGain);
    rGain.connect(this.masterGain);
    rumble.start(now, Math.random() * 4);
    rumble.stop(now + 4.2);
  }

  private clearThunderTimers() {
    this.thunderTimers.forEach((id) => window.clearTimeout(id));
    this.thunderTimers = [];
  }

  public dispose() {
    this.clearThunderTimers();
    this.sources.forEach((s) => {
      try {
        s.stop();
      } catch {
        // already stopped
      }
    });
    this.sources = [];
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
