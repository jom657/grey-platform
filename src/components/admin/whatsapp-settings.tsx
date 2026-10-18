"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Wifi, WifiOff, Loader2, RefreshCw, Cloud, Copy, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  disconnectWhatsapp,
  saveWhapiToken,
  getWhapiSetupStatus,
  getWhapiPairingQrAction,
  reconcileWhatsappMessages,
} from "@/actions/whatsapp";
import type { ReconcileResult } from "@/lib/whatsapp/reconcile";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface Props {
  initialStatus: "DISCONNECTED" | "QR_PENDING" | "CONNECTED";
  initialPhone: string | null;
}

type WhapiSetup = Awaited<ReturnType<typeof getWhapiSetupStatus>>;

export function WhatsappSettings({ initialStatus, initialPhone }: Props) {
  const [status, setStatus] = useState(initialStatus);
  const [phone, setPhone] = useState(initialPhone);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const esRef = useRef<EventSource | null>(null);

  // Whapi state
  const [setup, setSetup] = useState<WhapiSetup>(null);
  const [tokenInput, setTokenInput] = useState("");
  const [whapiQr, setWhapiQr] = useState<string | null>(null);
  const [isReconciling, startReconcile] = useTransition();
  const [reconcileResult, setReconcileResult] = useState<ReconcileResult | null>(null);

  const refreshSetup = () => {
    void getWhapiSetupStatus().then(setSetup);
  };

  useEffect(() => {
    refreshSetup();
  }, []);

  const startQRStream = () => {
    if (esRef.current) esRef.current.close();
    setQrDataUrl(null);
    setStatus("QR_PENDING");

    const es = new EventSource("/api/whatsapp/qr");
    esRef.current = es;

    es.onmessage = (e) => {
      const data = JSON.parse(e.data);
      if (data.qr) {
        setQrDataUrl(data.qr);
      }
      if (data.connected) {
        setStatus("CONNECTED");
        setPhone(data.phoneNumber);
        setQrDataUrl(null);
        es.close();
        toast.success("WhatsApp connected!");
      }
    };

    es.onerror = () => {
      es.close();
      setStatus("DISCONNECTED");
      setQrDataUrl(null);
      toast.error("Connection failed. Please try again.");
    };
  };

  useEffect(() => {
    if (initialStatus === "QR_PENDING") {
      startQRStream();
    }
    return () => {
      esRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDisconnect = () => {
    startTransition(async () => {
      const result = await disconnectWhatsapp();
      if (result.error) {
        toast.error(result.error);
      } else {
        setStatus("DISCONNECTED");
        setPhone(null);
        setQrDataUrl(null);
        toast.success("WhatsApp disconnected");
      }
    });
  };

  const handleSaveToken = () => {
    startTransition(async () => {
      const result = await saveWhapiToken(tokenInput);
      if (result.ok) {
        toast.success("Whapi token saved");
        setTokenInput("");
        refreshSetup();
      } else {
        toast.error(result.error ?? "Save failed");
      }
    });
  };

  const handlePairWhapi = () => {
    startTransition(async () => {
      const result = await getWhapiPairingQrAction();
      if (result.ok) {
        if (result.qrPng) {
          setWhapiQr(result.qrPng);
        } else {
          toast.success("Phone is already paired with Whapi.Cloud");
          refreshSetup();
        }
      } else {
        toast.error(result.error ?? "Failed to fetch QR");
      }
    });
  };

  const handleReconcile = () => {
    startReconcile(async () => {
      const res = await reconcileWhatsappMessages();
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setReconcileResult(res.result);
      refreshSetup();
      const failed = res.result.groups.filter((g) => g.error).length;
      const summary =
        res.result.recovered === 0
          ? "No missed messages found"
          : `Recovered ${res.result.recovered} message${res.result.recovered === 1 ? "" : "s"}`;
      if (failed > 0) {
        toast.warning(`${summary}. ${failed} group${failed === 1 ? "" : "s"} failed.`);
      } else {
        toast.success(summary);
      }
    });
  };

  const handleCopyWebhook = () => {
    if (!setup) return;
    void navigator.clipboard.writeText(setup.webhookUrl);
    toast.success("Webhook URL copied");
  };

  return (
    <div className="space-y-6">
      {/* Legacy Baileys connection card */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {status === "CONNECTED" ? (
              <Wifi className="h-5 w-5 text-green-500" />
            ) : (
              <WifiOff className="h-5 w-5 text-muted-foreground" />
            )}
            Connection Status (Baileys legacy)
          </CardTitle>
          <CardDescription>
            In-process WhatsApp Web socket. Active when WHATSAPP_PROVIDER=baileys.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {status === "CONNECTED" && (
            <div className="flex items-center justify-between rounded-lg border p-4">
              <div>
                <p className="text-sm font-medium">Connected</p>
                <p className="text-xs text-muted-foreground">{phone}</p>
              </div>
              <Button
                variant="destructive"
                size="sm"
                onClick={handleDisconnect}
                disabled={isPending}
              >
                {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Disconnect
              </Button>
            </div>
          )}

          {status === "DISCONNECTED" && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Not connected. Click below to generate a QR code, then scan it
                with the WhatsApp app on your company phone.
              </p>
              <Button
                onClick={startQRStream}
                className="gap-2"
                disabled={(status as string) === "QR_PENDING"}
              >
                <RefreshCw className="h-4 w-4" />
                Connect WhatsApp
              </Button>
            </div>
          )}

          {status === "QR_PENDING" && (
            <div className="space-y-3">
              {qrDataUrl ? (
                <div className="flex flex-col items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={qrDataUrl}
                    alt="WhatsApp QR Code"
                    className="rounded-lg border"
                    width={256}
                    height={256}
                  />
                  <p className="text-xs text-muted-foreground text-center">
                    Open WhatsApp → Linked Devices → Link a Device → scan this
                    code
                  </p>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Generating QR code...
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Whapi.Cloud setup card */}
      {setup && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Cloud className="h-5 w-5 text-primary" />
              Whapi.Cloud setup
            </CardTitle>
            <CardDescription>
              Hosted gateway that owns the persistent WhatsApp connection.
              Active when WHATSAPP_PROVIDER=whapi.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {/* API token */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                API token
              </label>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder={
                    setup.hasToken
                      ? "Token already set — paste to replace"
                      : "Paste your Whapi channel token"
                  }
                  className="flex-1 h-9 rounded-md border border-border/60 bg-background px-3 text-sm"
                />
                <Button
                  size="sm"
                  onClick={handleSaveToken}
                  disabled={isPending || tokenInput.trim().length === 0}
                >
                  {isPending && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                  Save
                </Button>
              </div>
              {setup.hasToken && (
                <p className="text-xs text-emerald-500">
                  ✓ Token stored (encrypted)
                </p>
              )}
            </div>

            {/* Webhook URL + secret status */}
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">Webhook</p>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded bg-muted px-2 py-1.5 text-xs">
                  {setup.webhookUrl}
                </code>
                <Button size="sm" variant="outline" onClick={handleCopyWebhook}>
                  <Copy className="h-3 w-3" />
                </Button>
              </div>
              <p
                className={cn(
                  "text-xs",
                  setup.webhookSecretConfigured
                    ? "text-emerald-500"
                    : "text-destructive"
                )}
              >
                {setup.webhookSecretConfigured
                  ? "✓ WHAPI_WEBHOOK_SECRET configured"
                  : "✗ WHAPI_WEBHOOK_SECRET missing"}
              </p>
              <p className="text-xs text-muted-foreground">
                Set this URL + the same secret in your Whapi.Cloud dashboard
                under Channels → Webhooks.
              </p>
            </div>

            {/* Pair phone */}
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                Pair phone
              </p>
              <Button
                size="sm"
                onClick={handlePairWhapi}
                disabled={isPending || !setup.hasToken}
              >
                {isPending ? (
                  <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                ) : null}
                Get pairing QR
              </Button>
              {whapiQr && (
                <div className="mt-2 flex flex-col items-center gap-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`data:image/png;base64,${whapiQr}`}
                    alt="Whapi pairing QR"
                    className="rounded-lg border h-48 w-48"
                  />
                  <p className="text-xs text-muted-foreground text-center">
                    Scan with the business phone&apos;s WhatsApp → Linked
                    devices.
                  </p>
                </div>
              )}
            </div>

            {/* Reconcile missed messages */}
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                Missed messages
              </p>
              <p className="text-xs text-muted-foreground">
                Pulls each linked group&apos;s history from Whapi since the
                newest message MagnetOS has, and adds anything the webhook
                missed. Missed /task replies and 📌 pins create their tasks.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-2"
                  onClick={handleReconcile}
                  disabled={
                    isReconciling ||
                    !setup.hasToken ||
                    setup.providerEnv !== "whapi" ||
                    setup.linkedGroupCount === 0
                  }
                >
                  {isReconciling ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <History className="h-3.5 w-3.5" />
                  )}
                  {isReconciling
                    ? "Reconciling…"
                    : `Reconcile ${setup.linkedGroupCount} group${setup.linkedGroupCount === 1 ? "" : "s"}`}
                </Button>
                {setup.lastReconciledAt && (
                  <span className="text-xs text-muted-foreground">
                    Last run {new Date(setup.lastReconciledAt).toLocaleString()}
                  </span>
                )}
              </div>
              {reconcileResult && reconcileResult.groups.some((g) => g.recovered > 0 || g.error) && (
                <ul className="mt-2 space-y-1 rounded-md border border-border/60 p-3 text-xs">
                  {reconcileResult.groups
                    .filter((g) => g.recovered > 0 || g.error)
                    .map((g) => (
                      <li key={g.groupId} className="flex items-baseline justify-between gap-3">
                        <span className="truncate">{g.name}</span>
                        {g.error ? (
                          <span className="shrink-0 text-destructive" title={g.error}>
                            Failed
                          </span>
                        ) : (
                          <span className="shrink-0 tabular-nums text-emerald-500">
                            +{g.recovered} recovered
                          </span>
                        )}
                      </li>
                    ))}
                </ul>
              )}
            </div>

            {/* Active provider banner */}
            <div className="rounded-md bg-muted/40 p-3 text-xs space-y-1">
              <p className="font-medium">
                Current provider:{" "}
                <code className="bg-card/60 px-1.5 py-0.5 rounded">
                  {setup.providerEnv}
                </code>
              </p>
              {setup.providerEnv !== "whapi" && (
                <p className="text-muted-foreground">
                  Flip <code>WHATSAPP_PROVIDER=whapi</code> in Railway to
                  activate the Whapi connection.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
