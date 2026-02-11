import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { CheckCircle2, KanbanSquare, Users, Zap } from "lucide-react";

export default async function Home() {
  const session = await auth();

  if (session?.user) {
    redirect("/dashboard");
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b">
        <div className="container mx-auto flex h-16 items-center justify-between px-4">
          <div className="flex items-center gap-2">
            <KanbanSquare className="h-6 w-6 text-primary" />
            <span className="text-xl font-bold">MM Task Tracker</span>
          </div>
          <div className="flex items-center gap-4">
            <Link href="/login">
              <Button variant="ghost">Sign in</Button>
            </Link>
            <Link href="/register">
              <Button>Get Started</Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        <section className="container mx-auto px-4 py-24 text-center">
          <h1 className="text-4xl font-bold tracking-tight sm:text-6xl">
            Manage Your Tasks with
            <span className="text-primary"> Clarity</span>
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg text-muted-foreground">
            A modern Kanban-style task management application. Organize projects,
            track progress, and collaborate with your team.
          </p>
          <div className="mt-10 flex items-center justify-center gap-4">
            <Link href="/register">
              <Button size="lg">Start for Free</Button>
            </Link>
            <Link href="/login">
              <Button variant="outline" size="lg">
                Sign In
              </Button>
            </Link>
          </div>
        </section>

        <section className="border-t bg-muted/30 py-24">
          <div className="container mx-auto px-4">
            <h2 className="text-center text-3xl font-bold">Features</h2>
            <div className="mt-12 grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-lg border bg-card p-6">
                <KanbanSquare className="h-10 w-10 text-primary" />
                <h3 className="mt-4 text-xl font-semibold">Kanban Boards</h3>
                <p className="mt-2 text-muted-foreground">
                  Visualize your workflow with drag-and-drop Kanban boards.
                </p>
              </div>
              <div className="rounded-lg border bg-card p-6">
                <CheckCircle2 className="h-10 w-10 text-primary" />
                <h3 className="mt-4 text-xl font-semibold">Subtasks</h3>
                <p className="mt-2 text-muted-foreground">
                  Break down complex tasks into manageable subtasks.
                </p>
              </div>
              <div className="rounded-lg border bg-card p-6">
                <Users className="h-10 w-10 text-primary" />
                <h3 className="mt-4 text-xl font-semibold">Collaboration</h3>
                <p className="mt-2 text-muted-foreground">
                  Assign tasks and comment to keep everyone in sync.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t py-8">
        <div className="container mx-auto px-4 text-center text-sm text-muted-foreground">
          <p>&copy; 2024 MM Task Tracker. All rights reserved.</p>
        </div>
      </footer>
    </div>
  );
}
