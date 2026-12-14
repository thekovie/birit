import type { BrowserContext, Page } from "@playwright/test";

const SCRIPT = `
(() => {
  const yt = (window.__yt = { calls: [], player: null, auto: true });
  class Player {
    constructor(el, options) {
      this.events = options.events;
      this.state = -1;
      this.time = 0;
      this.volume = 100;
      this.muted = false;
      yt.player = this;
      const box = document.createElement("div");
      box.setAttribute("data-testid", "yt-stub");
      box.style.cssText = "width:100%;height:100%";
      el.replaceWith(box);
      yt.calls.push(["create", options.playerVars]);
      // __ytHold keeps the player from ever getting ready, like a YouTube script that loads but never starts.
      if (!window.__ytHold) setTimeout(() => this.events.onReady({ target: this }), 0);
    }
    set(state) {
      this.state = state;
      this.events.onStateChange({ data: state, target: this });
    }
    loadVideoById(arg) {
      const spec = typeof arg === "string" ? { videoId: arg } : arg;
      yt.calls.push(["loadVideoById", spec.videoId, spec.startSeconds ?? 0]);
      this.time = spec.startSeconds ?? 0;
      if (yt.auto) setTimeout(() => this.set(1), 50);
    }
    playVideo() { yt.calls.push(["playVideo"]); setTimeout(() => this.set(1), 0); }
    pauseVideo() { yt.calls.push(["pauseVideo"]); setTimeout(() => this.set(2), 0); }
    stopVideo() { yt.calls.push(["stopVideo"]); this.state = 5; }
    seekTo(s, ahead) { yt.calls.push(["seekTo", s, ahead]); this.time = s; }
    setVolume(v) { yt.calls.push(["setVolume", v]); this.volume = v; }
    getVolume() { return this.volume; }
    mute() { yt.calls.push(["mute"]); this.muted = true; }
    unMute() { yt.calls.push(["unMute"]); this.muted = false; }
    isMuted() { return this.muted; }
    getCurrentTime() { return this.time; }
    getDuration() { return 180; }
    getPlayerState() { return this.state; }
    destroy() {}
  }
  window.YT = { PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 }, Player };
  yt.end = () => yt.player.set(0);
  yt.error = (code) => yt.player.events.onError({ data: code, target: yt.player });
  setTimeout(() => window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(), 0);
})();
`;

/** Replaces YouTube's iframe_api with a fake YT.Player that records every call in window.__yt.calls. */
export async function stubYouTube(context: BrowserContext) {
  await context.route("https://www.youtube.com/iframe_api", (route) => route.fulfill({ contentType: "text/javascript", body: SCRIPT }));
}

export const ytCalls = (page: Page): Promise<unknown[][]> => page.evaluate(() => (window as unknown as { __yt?: { calls: unknown[][] } }).__yt?.calls ?? []);
export const ytLoads = async (page: Page): Promise<string[]> => (await ytCalls(page)).filter((c) => c[0] === "loadVideoById").map((c) => String(c[1]));
export const ytEnd = (page: Page) => page.evaluate(() => (window as unknown as { __yt: { end: () => void } }).__yt.end());
export const ytError = (page: Page, code: number) => page.evaluate((c) => (window as unknown as { __yt: { error: (c: number) => void } }).__yt.error(c), code);
export const ytHold = (page: Page, hold: boolean) => page.evaluate((h) => ((window as unknown as { __ytHold: boolean }).__ytHold = h), hold);
/** The recorded calls of one kind, e.g. `ytCallsOf(page, "seekTo")`. */
export const ytCallsOf = async (page: Page, name: string): Promise<unknown[][]> => (await ytCalls(page)).filter((c) => c[0] === name);
