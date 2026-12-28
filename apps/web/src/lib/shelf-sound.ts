// Two sounds, made here rather than loaded: a knock when a book goes back on
// the shelf and a rustle when a page turns. Off until the reader asks, and a
// little different every time so it never sounds stamped.

const STORAGE_KEY = "loas-shelf-sound";

const KNOCK_HZ = 190;
const KNOCK_Q = 5;
const KNOCK_SECONDS = 0.13;
const KNOCK_VOLUME = 1.6;
const RUSTLE_HZ = 3200;
const RUSTLE_Q = 0.6;
const RUSTLE_SECONDS = 0.2;
const RUSTLE_VOLUME = 0.16;
/** Each burst varies in pitch by up to this much either way. */
const PITCH_WOBBLE = 0.1;
/** The noise swells in over the first third and dies away squared. */
const ATTACK = 3;
const ATTACK_FLOOR = 0.2;

let context: AudioContext | null = null;

export function soundOn(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

/** Turns the sounds on or off and remembers it. Turning on plays the knock. */
export function setSoundOn(on: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
  } catch {
    // A private window with storage off still gets sound for the visit.
  }
  if (on) {
    context ??= new AudioContext();
    context.resume().then(knock, () => undefined);
  }
}

function burst(hz: number, q: number, seconds: number, volume: number): void {
  if (!(context && soundOn())) {
    return;
  }
  const length = Math.floor(context.sampleRate * seconds);
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    const at = i / length;
    const swell = Math.sin(Math.PI * Math.min(1, at * ATTACK + ATTACK_FLOOR));
    data[i] = (Math.random() * 2 - 1) * swell * (1 - at) ** 2;
  }
  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  const gain = context.createGain();
  source.buffer = buffer;
  filter.type = "bandpass";
  filter.frequency.value =
    hz * (1 - PITCH_WOBBLE + Math.random() * PITCH_WOBBLE * 2);
  filter.Q.value = q;
  gain.gain.value = volume;
  source.connect(filter).connect(gain).connect(context.destination);
  source.start();
}

export function knock(): void {
  burst(KNOCK_HZ, KNOCK_Q, KNOCK_SECONDS, KNOCK_VOLUME);
}

/** `strength` 1 is a full page turn; the open riffle is softer. */
export function rustle(strength: number): void {
  burst(RUSTLE_HZ, RUSTLE_Q, RUSTLE_SECONDS, RUSTLE_VOLUME * strength);
}
