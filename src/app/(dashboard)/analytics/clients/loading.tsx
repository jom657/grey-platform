export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8">
      <div className="rounded-2xl border border-border/60 p-6 space-y-4 animate-pulse">
        <div className="h-6 w-48 rounded bg-muted/40" />
        <div className="h-4 w-64 rounded bg-muted/30" />
        <div className="space-y-2 pt-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-10 rounded-md bg-muted/20" />
          ))}
        </div>
      </div>
    </div>
  );
}
