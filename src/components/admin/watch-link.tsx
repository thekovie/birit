import { ExternalLink } from "lucide-react";

export function WatchLink({ videoId }: { videoId: string }) {
  return (
    <a href={`https://www.youtube.com/watch?v=${videoId}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-magenta-ink underline-offset-4 hover:underline">
      Watch on YouTube
      <ExternalLink className="size-4" aria-hidden />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}
