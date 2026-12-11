import { ISSUE_STATUSES } from "@commitpano/shared";

// Geçici ana sayfa; pano Faz 2'de gelecek.
export default function Home() {
  return (
    <div className="flex flex-col gap-2">
      <h1 className="text-2xl font-semibold">Hoş geldin</h1>
      <p className="text-sm text-muted-foreground">
        Sütunlar: {ISSUE_STATUSES.join(" → ")}
      </p>
    </div>
  );
}
