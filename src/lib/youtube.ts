export type YouTubeParse =
  | { ok: true; videoId: string; canonicalUrl: string }
  | { ok: false; reason: "not_youtube" | "playlist_only" | "shorts" | "malformed" | "invalid_id" };

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
export const isVideoId = (id: string) => VIDEO_ID.test(id);
const WATCH_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
const SHORT_HOST = "youtu.be";
const NOCOOKIE_HOSTS = new Set(["youtube-nocookie.com", "www.youtube-nocookie.com"]);
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

const fail = (reason: Extract<YouTubeParse, { ok: false }>["reason"]): YouTubeParse => ({ ok: false, reason });

// 11 characters, so they pass the id pattern, but they are playlist and channel embeds, not videos.
const EMBED_NON_VIDEOS: Record<string, "playlist_only" | "malformed"> = { videoseries: "playlist_only", live_stream: "malformed" };

function embedVideo(id: string | undefined): YouTubeParse {
  const refused = id !== undefined && Object.hasOwn(EMBED_NON_VIDEOS, id) ? EMBED_NON_VIDEOS[id] : undefined;
  return refused ? fail(refused) : video(id);
}

function video(id: string | undefined): YouTubeParse {
  if (id === undefined || id === "") return fail("malformed");
  if (!VIDEO_ID.test(id)) return fail("invalid_id");
  return { ok: true, videoId: id, canonicalUrl: `https://www.youtube.com/watch?v=${id}` };
}

// Exact host allowlist, never substring matching. Every parameter except the id is dropped so a Mix or
// playlist link can never take over the queue or start mid-song.
export function parseYouTubeUrl(input: string): YouTubeParse {
  const text = input.trim();
  if (text === "" || /\s/.test(text)) return fail("malformed");
  let url: URL;
  try {
    url = new URL(SCHEME.test(text) ? text : `https://${text}`);
  } catch {
    return fail("malformed");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return fail("malformed");
  const host = url.hostname;
  const known = WATCH_HOSTS.has(host) || host === SHORT_HOST || NOCOOKIE_HOSTS.has(host);
  if (!known) return fail("not_youtube");
  if (url.username || url.password || url.port) return fail("malformed");

  const segments = url.pathname.split("/").filter(Boolean);
  if (host === SHORT_HOST) return segments.length === 1 ? video(segments[0]) : fail("malformed");
  if (NOCOOKIE_HOSTS.has(host)) return segments.length === 2 && segments[0] === "embed" ? embedVideo(segments[1]) : fail("malformed");

  const [first, second] = segments;
  if (first === "shorts") return fail("shorts");
  if (first === "playlist") return fail("playlist_only");
  if (first === "embed" && segments.length === 2) return embedVideo(second);
  if (first === "watch" && segments.length === 1) {
    const id = url.searchParams.get("v") ?? undefined;
    if (!id && url.searchParams.has("list")) return fail("playlist_only");
    return video(id);
  }
  return fail("malformed");
}

/** Thumbnails come from the id alone, so lists never need an oEmbed call. */
export const thumbnailUrl = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
