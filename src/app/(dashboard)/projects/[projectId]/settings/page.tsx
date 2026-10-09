"use client";

import { use, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateProject, deleteProject } from "@/actions/projects";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Save,
  Settings2,
  Trash2,
} from "lucide-react";
import NextLink from "next/link";
import { ProjectMembersSettings } from "@/components/project/project-members-settings";
import { ProjectIntegrationsPanel } from "@/components/project/project-integrations-panel";
import { ProjectServicesPanel } from "@/components/project/project-services-panel";
import { MuseConnectorCard } from "@/components/project/muse-connector-card";

interface ProjectSettingsPageProps {
  params: Promise<{ projectId: string }>;
}

export default function ProjectSettingsPage({ params }: ProjectSettingsPageProps) {
  const { projectId } = use(params);
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [project, setProject] = useState<{
    name: string;
    description: string | null;
    ownerId: string;
  } | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    async function loadData() {
      try {
        const res = await fetch(`/api/projects/${projectId}`);
        const data = await res.json();
        if (data.project) {
          setProject(data.project);
          setName(data.project.name);
          setDescription(data.project.description || "");
        }
      } catch {
        setError("Failed to load project");
      }
    }
    loadData();
  }, [projectId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess(false);

    const formData = new FormData();
    formData.set("name", name);
    formData.set("description", description);

    startTransition(async () => {
      const result = await updateProject(projectId, formData);
      if (result.error) {
        setError(result.error);
      } else {
        setSuccess(true);
        setTimeout(() => setSuccess(false), 3000);
      }
    });
  };

  const handleDelete = async () => {
    if (!confirm("Are you sure you want to delete this project? This action cannot be undone.")) return;
    startTransition(async () => {
      const result = await deleteProject(projectId);
      if (result.error) {
        setError(result.error);
      } else {
        router.push("/projects");
      }
    });
  };

  if (!project) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="mx-auto max-w-3xl space-y-6">
        {/* Page header */}
        <div className="space-y-4">
          <NextLink
            href={`/projects/${projectId}`}
            className="inline-flex items-center text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="mr-1.5 h-4 w-4" />
            Back to project
          </NextLink>
          <div className="flex items-start gap-3.5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
              <Settings2 className="h-[22px] w-[22px]" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary/80">
                Manage
              </p>
              <h1 className="text-2xl font-bold tracking-tight sm:text-[28px]">
                Project settings
              </h1>
              <p className="mt-0.5 truncate text-sm text-muted-foreground">
                {project.name}
              </p>
            </div>
          </div>
        </div>

        {/* Project details */}
        <Card>
          <CardHeader>
            <CardTitle className="text-[17px]">Project details</CardTitle>
            <CardDescription>Update your project name and description.</CardDescription>
          </CardHeader>
          <form onSubmit={handleSave}>
            <CardContent className="space-y-5">
              {error && (
                <div className="flex items-center gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {error}
                </div>
              )}
              {success && (
                <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-600 ring-1 ring-inset ring-emerald-500/25 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  Project updated successfully.
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="name" className="text-[13px] font-medium">
                  Project name
                </Label>
                <Input
                  id="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  disabled={isPending}
                  className="h-11 text-[15px]"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="description" className="text-[13px] font-medium">
                  Description
                </Label>
                <Textarea
                  id="description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={isPending}
                  rows={5}
                  className="resize-none"
                />
              </div>
            </CardContent>
            <CardFooter>
              <Button type="submit" disabled={isPending} className="min-w-[150px]">
                {isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="mr-2 h-4 w-4" />
                )}
                Save changes
              </Button>
            </CardFooter>
          </form>
        </Card>

        {/* Onboarding services — drives the guided wizard's steps */}
        <ProjectServicesPanel projectId={projectId} />

        {/* Integrations — Drive, HighLevel, WhatsApp */}
        <ProjectIntegrationsPanel projectId={projectId} />

        {/* Muse connector — per-client keys for the client's Muse (admin/manager only) */}
        <MuseConnectorCard projectId={projectId} />

        {/* Members */}
        <ProjectMembersSettings projectId={projectId} ownerId={project.ownerId} />

        <Separator />

        {/* Danger Zone */}
        <Card className="border-destructive/40">
          <CardHeader>
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-destructive/12 text-destructive ring-1 ring-inset ring-destructive/25">
                <Trash2 className="h-4 w-4" />
              </span>
              <div>
                <CardTitle className="text-destructive">Danger zone</CardTitle>
                <CardDescription>Irreversible and destructive actions</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              Once you delete a project, there is no going back. All tasks, subtasks, and comments
              will be permanently deleted.
            </p>
          </CardContent>
          <CardFooter>
            <Button variant="destructive" onClick={handleDelete} disabled={isPending}>
              {isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="mr-2 h-4 w-4" />
              )}
              Delete project
            </Button>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
