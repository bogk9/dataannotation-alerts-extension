import { DEFAULT_BEEP_SOUND } from "../config.js";

const audioFiles = {
  chime: new URL("./sound-1-chime.mp3", import.meta.url).href,
  light: new URL("./sound-2-light.mp3", import.meta.url).href,
  reverb: new URL("./sound-3-reverb.mp3", import.meta.url).href,
  surprise: new URL("./fart.mp3", import.meta.url).href,
};

type SoundPreset = keyof typeof audioFiles;
export function normalizeNotificationSoundPreset(value: string | null | undefined): SoundPreset {
  if (value && Object.prototype.hasOwnProperty.call(audioFiles, value)) return value as SoundPreset;
  return DEFAULT_BEEP_SOUND;
}

export async function playNotificationSound(value: string | null | undefined): Promise<void> {
  const audio = new Audio(audioFiles[normalizeNotificationSoundPreset(value)]);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      // The longest bundled clip is just over two seconds. A stalled player
      // must release the offscreen playback lock for the next alert.
      timeout = setTimeout(() => reject(new Error("Alert sound timed out")), 10_000);
      audio.onended = () => resolve();
      audio.onabort = () => reject(new Error("Alert sound aborted"));
      audio.onerror = () => reject(new Error("Could not play alert sound"));
      audio.play().catch(reject);
    });
  } finally {
    clearTimeout(timeout);
    audio.onended = audio.onabort = audio.onerror = null;
    audio.pause();
  }
}
