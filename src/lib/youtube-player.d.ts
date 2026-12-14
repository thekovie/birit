// The one declaration of the YouTube IFrame Player API that Birit uses (https://developers.google.com/youtube/iframe_api_reference).
interface YtPlayerEvent<T = number> {
  data: T;
  target: YtPlayer;
}
interface YtPlayer {
  /** Only ever a single video id: playlists and Mix lists are never loaded. */
  loadVideoById(video: string | { videoId: string; startSeconds?: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  setVolume(level: number): void;
  getVolume(): number;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  destroy(): void;
}
interface YtPlayerOptions {
  width?: string | number;
  height?: string | number;
  playerVars?: Record<string, string | number>;
  events?: {
    onReady?: (event: YtPlayerEvent<undefined>) => void;
    onStateChange?: (event: YtPlayerEvent) => void;
    onError?: (event: YtPlayerEvent) => void;
    onAutoplayBlocked?: (event: YtPlayerEvent<undefined>) => void;
  };
}
interface Window {
  YT?: { Player: new (element: HTMLElement, options: YtPlayerOptions) => YtPlayer };
  onYouTubeIframeAPIReady?: () => void;
}
