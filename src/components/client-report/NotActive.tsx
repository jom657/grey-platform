// Same view for an unknown, revoked or expired link: it never says which, and carries no brand.
export function NotActive() {
  return (
    <main className="client-report report-page flex h-dvh items-center justify-center px-6">
      <p className="report-card max-w-sm text-center text-[15px] text-muted-foreground">This report link isn&apos;t active. Ask your agency for a new one.</p>
    </main>
  );
}
