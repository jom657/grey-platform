"use client";

// In-app service picker for a project's guided onboarding. Replaces the
// SQL/n8n-only path for setting which services a client purchased — the
// selected set drives which steps the onboarding wizard resolves. Team-only
// (the server action rejects CLIENT users). Mounted on Project Settings.

import { useEffect, useState, useTransition } from "react";
import { ServiceCode } from "@prisma/client";
import { getProjectServices, setProjectServices } from "@/actions/onboarding";
import { SERVICE_META } from "@/lib/onboarding/catalog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Check, ClipboardList, Loader2 } from "lucide-react";

interface ProjectServicesPanelProps {
  projectId: string;
}

// Stable display order, mirroring the catalog's SERVICE_ORDER.
const SERVICE_ORDER: ServiceCode[] = [
  ServiceCode.SEO,
  ServiceCode.LOCAL_SEO,
  ServiceCode.GBP,
  ServiceCode.PPC_GOOGLE,
  ServiceCode.LSA,
  ServiceCode.META_ADS,
  ServiceCode.WEB_DESIGN,
  ServiceCode.BRAND_LOGO,
];

function sameSet(a: ServiceCode[], b: ServiceCode[]): boolean {
  if (a.length !== b.length) return false;
  const sb = new Set(b);
  return a.every((c) => sb.has(c));
}

export function ProjectServicesPanel({ projectId }: ProjectServicesPanelProps) {
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState<ServiceCode[]>([]);
  const [selected, setSelected] = useState<Set<ServiceCode>>(new Set());
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const services = await getProjectServices(projectId);
      if (cancelled) return;
      if (services) {
        setSaved(services);
        setSelected(new Set(services));
      }
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const toggle = (code: ServiceCode) => {
    setSuccess(false);
    setError("");
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const selectedArr = SERVICE_ORDER.filter((c) => selected.has(c));
  const dirty = !sameSet(selectedArr, saved);

  const handleSave = () => {
    setError("");
    setSuccess(false);
    startTransition(async () => {
      const res = await setProjectServices(projectId, selectedArr);
      if (res.ok && res.services) {
        setSaved(res.services);
        setSelected(new Set(res.services));
        setSuccess(true);
        setTimeout(() => setSuccess(false), 3000);
      } else {
        setError(res.error || "Failed to save services");
      }
    });
  };

  if (!loaded) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-10">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ClipboardList className="h-5 w-5" />
          Onboarding Services
        </CardTitle>
        <CardDescription>
          Pick the services this client purchased. The selection drives which
          steps appear in their guided onboarding wizard.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </div>
        )}
        {success && (
          <div className="rounded-md bg-green-100 p-3 text-sm text-green-700 dark:bg-green-500/15 dark:text-green-400">
            Services updated.
          </div>
        )}

        <div className="grid gap-2 sm:grid-cols-2">
          {SERVICE_ORDER.map((code) => {
            const meta = SERVICE_META[code];
            const isOn = selected.has(code);
            return (
              <button
                key={code}
                type="button"
                onClick={() => toggle(code)}
                disabled={isPending}
                aria-pressed={isOn}
                className={`flex items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
                  isOn
                    ? "border-primary/40 bg-primary/5"
                    : "border-border hover:bg-muted/50"
                } ${isPending ? "opacity-60" : ""}`}
              >
                <span
                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                    isOn
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background"
                  }`}
                >
                  {isOn && <Check className="h-3.5 w-3.5" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{meta.label}</span>
                  <span className="block text-xs text-muted-foreground">
                    {meta.blurb}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </CardContent>
      <CardFooter className="flex items-center gap-3">
        <Button onClick={handleSave} disabled={!dirty || isPending}>
          {isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Check className="mr-2 h-4 w-4" />
          )}
          Save Services
        </Button>
        {dirty && !isPending && (
          <span className="text-xs text-muted-foreground">Unsaved changes</span>
        )}
      </CardFooter>
    </Card>
  );
}
