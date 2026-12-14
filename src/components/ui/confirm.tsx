import { Button } from "@/components/ui/button";

export function Confirm({ label, body, action, keepLabel = "Keep", busy, onKeep, onConfirm }: {
  label: string;
  body: string;
  action: string;
  keepLabel?: string;
  busy: boolean;
  onKeep: () => void;
  onConfirm: () => void;
}) {
  return (
    <div role="group" aria-label={label} className="mt-2 grid gap-2 rounded-md border border-line px-4 py-3">
      <p className="font-semibold">{label}</p>
      <p className="text-sm text-fg-muted">{body}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={onKeep}>
          {keepLabel}
        </Button>
        <Button variant="danger" disabled={busy} onClick={onConfirm}>
          {action}
        </Button>
      </div>
    </div>
  );
}
