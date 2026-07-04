export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 py-8">
      <div className="h-8 w-40 rounded-lg bg-muted/40 animate-pulse" />
      <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="h-[84px] rounded-2xl bg-muted/30 animate-pulse" />
        ))}
      </div>
      <div className="mt-6 h-64 rounded-2xl bg-muted/20 animate-pulse" />
    </div>
  );
}
