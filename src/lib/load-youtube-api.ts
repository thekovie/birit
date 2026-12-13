let loading: Promise<void> | null = null;

/** Loads YouTube's `iframe_api` once. A failed load can be tried again by calling this again. */
export function loadYouTubeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve();
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error("The YouTube player script didn’t load."));
    };
    document.head.append(script);
  });
  return loading;
}
