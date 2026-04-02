"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Wifi, WifiOff, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { disconnectWhatsapp } from "@/actions/whatsapp";
import { toast } from "sonner";

interface Props {
  initialStatus: "DISCONNECTED" | "QR_PENDING" | "CONNECTED";
  initialPhone: string | null;
}

export function WhatsappSettings({ initialStatus, initialPhone }: Props) {
  const [status, setStatus] = useState(initialStatus);
  const [phone, setPhone] = useState(initialPhone);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const esRef = useRef<EventSource | null>(null);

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

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {status === "CONNECTED" ? (
              <Wifi className="h-5 w-5 text-green-500" />
            ) : (
              <WifiOff className="h-5 w-5 text-muted-foreground" />
            )}
            Connection Status
          </CardTitle>
          <CardDescription>
            One shared WhatsApp account for all projects.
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
              <Button onClick={startQRStream} className="gap-2" disabled={(status as string) === "QR_PENDING"}>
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
    </div>
  );
}
