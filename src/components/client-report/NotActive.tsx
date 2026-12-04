// Same view for an unknown, revoked or expired link: it never says which, and carries no brand.
export function NotActive() {
  return (
    <main className="flex h-screen items-center justify-center bg-background px-6">
      <p className="text-center text-sm text-muted-foreground">This report link isn&apos;t active. Ask your agency for a new one.</p>
    </main>
  );
}
