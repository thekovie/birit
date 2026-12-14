import { describe, expect, it } from "vitest";
import { parseYouTubeUrl } from "@/lib/youtube";

const ID = "dQw4w9WgXcQ";
const CANON = `https://www.youtube.com/watch?v=${ID}`;

describe("parseYouTubeUrl accepts", () => {
  const accepted: [string, string][] = [
    ["regular watch URL", `https://www.youtube.com/watch?v=${ID}`],
    ["no www", `https://youtube.com/watch?v=${ID}`],
    ["shortened URL", `https://youtu.be/${ID}`],
    ["mobile URL", `https://m.youtube.com/watch?v=${ID}`],
    ["embedded URL", `https://www.youtube.com/embed/${ID}`],
    ["nocookie embed", `https://www.youtube-nocookie.com/embed/${ID}`],
    ["Mix parameters", `https://www.youtube.com/watch?v=${ID}&list=RD${ID}&start_radio=1`],
    ["playlist video URL", `https://www.youtube.com/watch?v=${ID}&list=PLabc123&index=4`],
    ["timestamp (short link)", `https://youtu.be/${ID}?t=95`],
    ["timestamp (watch)", `https://www.youtube.com/watch?v=${ID}&t=1m35s`],
    ["tracking parameters", `https://youtu.be/${ID}?si=abc123&utm_source=chat&feature=share`],
    ["surrounding whitespace", `  https://youtu.be/${ID}\n`],
    ["upper-case host", `HTTPS://WWW.YOUTUBE.COM/watch?v=${ID}`],
    ["missing scheme", `youtube.com/watch?v=${ID}`],
    ["missing scheme (short)", `youtu.be/${ID}`],
    ["http", `http://www.youtube.com/watch?v=${ID}`],
    ["id with dash and underscore", "https://youtu.be/a-b_c-d_e-f"],
  ];
  it.each(accepted)("%s", (_name, input) => {
    const result = parseYouTubeUrl(input);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.videoId).toBe(input.includes("a-b_c") ? "a-b_c-d_e-f" : ID);
      expect(result.canonicalUrl).toBe(`https://www.youtube.com/watch?v=${result.videoId}`);
    }
  });

  it("reduces five URL forms of one video, with a Mix and a timestamp, to one id", () => {
    const forms = [`https://youtu.be/${ID}?t=95&si=x`, `https://m.youtube.com/watch?v=${ID}&list=RD${ID}&start_radio=1`, `https://www.youtube.com/embed/${ID}`, `youtube.com/watch?v=${ID}&t=1m35s`, `https://www.youtube-nocookie.com/embed/${ID}`];
    expect(new Set(forms.map((u) => (parseYouTubeUrl(u) as { videoId: string }).videoId))).toEqual(new Set([ID]));
  });

  it("normalizes every format of one video to the same canonical URL", () => {
    const urls = accepted.map(([, input]) => input).filter((input) => input.includes(ID));
    expect(new Set(urls.map((u) => (parseYouTubeUrl(u) as { canonicalUrl: string }).canonicalUrl))).toEqual(new Set([CANON]));
  });
});

describe("parseYouTubeUrl rejects", () => {
  const rejected: [string, string, string][] = [
    ["playlist-only URL", "https://www.youtube.com/playlist?list=PLabc123", "playlist_only"],
    ["watch with list but no video", "https://www.youtube.com/watch?list=PLabc123", "playlist_only"],
    ["playlist embed", "https://www.youtube.com/embed/videoseries?list=PLabc123", "playlist_only"],
    ["nocookie playlist embed", "https://www.youtube-nocookie.com/embed/videoseries?list=PLabc123", "playlist_only"],
    ["live channel embed", "https://www.youtube.com/embed/live_stream?channel=UCabc", "malformed"],
    ["Shorts URL", `https://www.youtube.com/shorts/${ID}`, "shorts"],
    ["non-YouTube URL", `https://vimeo.com/${ID}`, "not_youtube"],
    ["lookalike suffix", `https://youtube.com.evil.example/watch?v=${ID}`, "not_youtube"],
    ["lookalike prefix", `https://evilyoutube.com/watch?v=${ID}`, "not_youtube"],
    ["lookalike youtu.be", `https://youtu.be.evil.example/${ID}`, "not_youtube"],
    ["host smuggled in the path", `https://evil.example/youtube.com/watch?v=${ID}`, "not_youtube"],
    ["userinfo trick", `https://www.youtube.com@evil.example/watch?v=${ID}`, "not_youtube"],
    ["userinfo on the real host", `https://user:pw@www.youtube.com/watch?v=${ID}`, "malformed"],
    ["javascript scheme", "javascript:alert(1)", "malformed"],
    ["ftp scheme", `ftp://www.youtube.com/watch?v=${ID}`, "malformed"],
    ["too short id", "https://www.youtube.com/watch?v=abc", "invalid_id"],
    ["too long id", `https://www.youtube.com/watch?v=${ID}extra`, "invalid_id"],
    ["bad characters in id", "https://www.youtube.com/watch?v=abc$%^defghi", "invalid_id"],
    ["short link with bad id", "https://youtu.be/not-an-id", "invalid_id"],
    ["watch without v", "https://www.youtube.com/watch", "malformed"],
    ["empty", "", "malformed"],
    ["whitespace only", "   ", "malformed"],
    ["words with spaces", "my favorite song", "malformed"],
    ["channel page", "https://www.youtube.com/@somechannel", "malformed"],
    ["live path", `https://www.youtube.com/live/${ID}`, "malformed"],
    ["nocookie watch", `https://www.youtube-nocookie.com/watch?v=${ID}`, "malformed"],
    ["port", `https://www.youtube.com:8443/watch?v=${ID}`, "malformed"],
    ["music.youtube.com", `https://music.youtube.com/watch?v=${ID}`, "not_youtube"],
    ["old /v/ path", `https://www.youtube.com/v/${ID}`, "malformed"],
    ["lookalike with a zero", `https://www.yo0tube.com/watch?v=${ID}`, "not_youtube"],
    ["wrong top-level domain", `https://www.youtube.co/watch?v=${ID}`, "not_youtube"],
    ["punycode lookalike", `https://xn--youtub-9ua.com/watch?v=${ID}`, "not_youtube"],
    ["unicode lookalike", `https://www.youtubе.com/watch?v=${ID}`, "not_youtube"],
  ];
  it.each(rejected)("%s", (_name, input, reason) => {
    expect(parseYouTubeUrl(input)).toEqual({ ok: false, reason });
  });
});

it("treats an 11-character prototype key as a plain id, not a lookup hit", () => {
  expect(parseYouTubeUrl("https://www.youtube.com/embed/constructor")).toEqual({ ok: true, videoId: "constructor", canonicalUrl: "https://www.youtube.com/watch?v=constructor" });
});
