// Same view for a revoked link, an archived client or an unknown token: it never says which and
// shows no agency or client. Also used for "too many tries" with that message.
export function AccessNotActive({ message = "This link is no longer active." }: { message?: string }) {
  return (
    <main className="client-surface flex min-h-dvh items-center justify-center bg-background px-6">
      <p className="text-center text-sm text-muted-foreground">{message}</p>
    </main>
  );
}
