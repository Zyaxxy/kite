/**
 * The market hub's voice.
 *
 * No audio files: a struck glass note per tile, built from oscillators and a
 * short noise transient, panned by where the tile sits on the board. The
 * context is created lazily so a restored preference never autoplays, and
 * nothing here touches `window` at module scope.
 */

export const HUB_SOUND_STORAGE_KEY = "kite:hub-sound";

/**
 * D major pentatonic, one note per tile. Tile indices run clockwise from the
 * back tile, so sweeping the ring plays the run in order and sweeping back
 * plays it in reverse.
 */
export const TILE_NOTES = [
  293.66, 329.63, 369.99, 440, 493.88, 587.33, 659.25, 739.99,
] as const;

/** Attack and tail of every articulation, in seconds. */
const ARTICULATION = 0.006;
const RELEASE = 0.08;

export function noteForTile(index: number): number {
  const length = TILE_NOTES.length;
  if (!Number.isFinite(index)) return TILE_NOTES[0];
  return TILE_NOTES[((Math.trunc(index) % length) + length) % length];
}

/** Tile world-x is -54, 0 or 54; keep the stereo field gentle, never hard-pan. */
export function panForTile(x: number): number {
  if (!Number.isFinite(x)) return 0;
  return Math.max(-0.42, Math.min(0.42, x / 128));
}

type AudioContextCtor = new (options?: AudioContextOptions) => AudioContext;

function contextConstructor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const scope = window as typeof window & {
    webkitAudioContext?: AudioContextCtor;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

export function isHubSoundSupported(): boolean {
  return contextConstructor() !== null;
}

export type HubSound = {
  /** Create or resume the context. Call from a real user gesture. */
  unlock: () => boolean;
  /** One struck tile; silent until the context is running. */
  playTile: (index: number, x: number) => void;
  /** The home chord, used to confirm that sound was switched on. */
  playHome: () => void;
  /** A short low tap when sound is switched off. */
  playOff: () => void;
  close: () => void;
};

type Partial = {
  ratio: number;
  gain: number;
  /** Share of the voice's decay this partial lives for. */
  decay: number;
  type?: OscillatorType;
};

export function createHubSound(): HubSound {
  let context: AudioContext | null = null;
  let master: GainNode | null = null;
  let noise: AudioBuffer | null = null;

  function ensure(): AudioContext | null {
    if (context && context.state !== "closed" && master) return context;
    const Ctor = contextConstructor();
    if (!Ctor) return null;
    let ctx: AudioContext;
    try {
      ctx = new Ctor({ latencyHint: "interactive" });
    } catch {
      return null;
    }
    const out = ctx.createGain();
    out.gain.value = 0.85;
    // Fast pointer sweeps stack notes; the limiter keeps the sum from clipping.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.knee.value = 8;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.18;
    out.connect(limiter).connect(ctx.destination);
    context = ctx;
    master = out;
    return ctx;
  }

  /** Run only once the context is running; browsers gate that on a gesture. */
  function whenRunning(run: (ctx: AudioContext, out: GainNode) => void) {
    // Never create a context here: hover is not a gesture. `unlock()` does.
    const ctx = context;
    const out = master;
    if (!ctx || ctx.state === "closed" || !out) return;
    if (ctx.state === "running") {
      run(ctx, out);
      return;
    }
    void ctx.resume().then(
      () => {
        if (ctx.state === "running" && master === out) run(ctx, out);
      },
      () => {
        // Autoplay still blocked; the next gesture tries again.
      },
    );
  }

  function voice(
    ctx: AudioContext,
    out: AudioNode,
    options: {
      frequency: number;
      pan: number;
      level: number;
      decay: number;
      delay?: number;
      partials: readonly Partial[];
    },
  ) {
    const start = ctx.currentTime + (options.delay ?? 0);
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(options.pan, start);
    panner.connect(out);

    let pending = options.partials.length;
    for (const partial of options.partials) {
      const end = start + options.decay * partial.decay;
      const peak = Math.max(0.0001, options.level * partial.gain);
      const envelope = ctx.createGain();
      envelope.gain.setValueAtTime(0.0001, start);
      envelope.gain.linearRampToValueAtTime(peak, start + ARTICULATION);
      envelope.gain.exponentialRampToValueAtTime(0.0001, end);
      envelope.connect(panner);

      const oscillator = ctx.createOscillator();
      oscillator.type = partial.type ?? "sine";
      oscillator.frequency.setValueAtTime(
        options.frequency * partial.ratio,
        start,
      );
      oscillator.connect(envelope);
      oscillator.start(start);
      oscillator.stop(end + RELEASE);
      oscillator.onended = () => {
        pending -= 1;
        if (pending === 0) panner.disconnect();
      };
    }
  }

  function buildNoise(ctx: AudioContext): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * 0.08));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let index = 0; index < length; index += 1) {
      data[index] = (Math.random() * 2 - 1) * (1 - index / length);
    }
    return buffer;
  }

  /** A band-limited tick that gives the mallet its contact. */
  function transient(
    ctx: AudioContext,
    out: AudioNode,
    pan: number,
    level: number,
  ) {
    if (!noise) noise = buildNoise(ctx);
    const start = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 2800;
    filter.Q.value = 0.9;
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(level, start);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + 0.05);
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    source.connect(filter).connect(envelope).connect(panner).connect(out);
    source.start(start);
    source.stop(start + 0.06);
    source.onended = () => panner.disconnect();
  }

  return {
    unlock() {
      const ctx = ensure();
      if (!ctx) return false;
      if (ctx.state === "suspended") void ctx.resume().catch(() => {});
      return true;
    },

    playTile(index, x) {
      whenRunning((ctx, out) => {
        const note = noteForTile(index);
        const pan = panForTile(x);
        const lift = Math.max(0, Math.min(1, index / (TILE_NOTES.length - 1)));
        voice(ctx, out, {
          frequency: note,
          pan,
          level: 0.085 - lift * 0.018,
          decay: 0.32 - lift * 0.06,
          partials: [
            { ratio: 1, gain: 1, decay: 1 },
            { ratio: 2.004, gain: 0.14, decay: 0.5 },
            { ratio: 3.012, gain: 0.05, decay: 0.3 },
          ],
        });
        transient(ctx, out, pan, 0.018);
      });
    },

    playHome() {
      whenRunning((ctx, out) => {
        [146.83, 220, 293.66, 369.99].forEach((frequency, step) => {
          voice(ctx, out, {
            frequency,
            pan: 0,
            level: 0.05,
            decay: 0.86 + step * 0.04,
            delay: step * 0.014,
            partials: [
              { ratio: 1, gain: 1, decay: 1 },
              { ratio: 2, gain: 0.07, decay: 0.55 },
            ],
          });
        });
      });
    },

    playOff() {
      whenRunning((ctx, out) => {
        voice(ctx, out, {
          frequency: 146.83,
          pan: 0,
          level: 0.05,
          decay: 0.2,
          partials: [{ ratio: 1, gain: 1, decay: 1 }],
        });
      });
    },

    close() {
      const ctx = context;
      context = null;
      master = null;
      noise = null;
      if (ctx && ctx.state !== "closed") void ctx.close().catch(() => {});
    },
  };
}
