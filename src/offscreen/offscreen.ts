/**
 * Offscreen document for playing audio (beep alert).
 *
 * Service workers cannot use AudioContext, so we create this offscreen
 * document from the background and send it a message to play the beep.
 */

import { playNotificationSound } from "../lib/notification-sound.js";

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== "PLAY_BEEP" || sender.id !== chrome.runtime.id) return;
  respond({ accepted: true });
  void playBeep(message.sound);
});

let isPlaying = false;

async function playBeep(sound: string | null | undefined): Promise<void> {
  if (isPlaying) {
    console.log(
      "[Offscreen] Beep already playing, ignoring concurrent request.",
    );
    return;
  }

  try {
    isPlaying = true;
    await playNotificationSound(sound);
  } catch (error) {
    console.warn("[DataAlert] Could not play alert sound", error);
  } finally {
    isPlaying = false;
  }
}
