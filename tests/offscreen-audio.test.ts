import { afterEach, expect, it, vi } from "vitest";

async function setupPlayer() {
  vi.resetModules();
  vi.useFakeTimers();
  const play = vi.fn().mockResolvedValue(undefined);
  const pause = vi.fn();
  const players: Array<{ onended?: () => void, onabort?: () => void, onerror?: () => void }> = [];
  vi.stubGlobal("Audio", class {
    play = play;
    pause = pause;
    constructor() { players.push(this as typeof players[number]); }
  });
  const listen = vi.fn();
  vi.stubGlobal("chrome", { runtime: { id: "test", onMessage: { addListener: listen } } });
  await import("../src/offscreen/offscreen");
  const handler = listen.mock.calls[0]![0];
  function beep() {
    const respond = vi.fn();
    handler({ type: "PLAY_BEEP", sound: "chime" }, { id: "test" }, respond);
    expect(respond).toHaveBeenCalledExactlyOnceWith({ accepted: true });
  }
  return { beep, players, pause, play };
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("releases stalled audio and plays the next alert", async () => {
  const { beep, players, play, pause } = await setupPlayer();
  beep();
  beep();
  expect(play).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(pause).toHaveBeenCalledOnce();
  beep();
  players[1]?.onended?.();
  await vi.advanceTimersByTimeAsync(11_000);
  expect(play).toHaveBeenCalledTimes(2);
});
