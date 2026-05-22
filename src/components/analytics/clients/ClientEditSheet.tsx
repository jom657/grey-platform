"use client";

import { useEffect, useState } from "react";
import {
  useForm,
  type UseFormRegister,
  type FieldErrors,
  type Path,
} from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Loader2, Trash2 } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  magnetClientPatchSchema,
  magnetClientCreateSchema,
  type MagnetClientPatch,
} from "@/lib/magnet/clients-admin-schema";
import {
  updateClient,
  createClient,
  deleteClient,
  type ClientWithProject,
} from "@/actions/analytics-clients";

type Mode = "edit" | "create";

type FormShape = MagnetClientPatch;

// Defined at module scope — stable identity, won't remount inputs on parent re-render.
function TextField({
  name,
  label,
  full,
  register,
  errors,
}: {
  name: Path<FormShape>;
  label: string;
  full?: boolean;
  register: UseFormRegister<FormShape>;
  errors: FieldErrors<FormShape>;
}) {
  const error = errors[name];
  return (
    <div className={full ? "col-span-2" : undefined}>
      <Label htmlFor={String(name)} className="text-[12px] text-muted-foreground">
        {label}
      </Label>
      <Input id={String(name)} {...register(name)} className="mt-1" />
      {error && (
        <p className="mt-1 text-[11px] text-rose-500">
          {String(error.message ?? "")}
        </p>
      )}
    </div>
  );
}

export function ClientEditSheet({
  open,
  onOpenChange,
  mode,
  client,
  onSaved,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: Mode;
  client: ClientWithProject | null;
  onSaved: (saved: ClientWithProject) => void;
  onDeleted?: (id: number) => void;
}) {
  const schema =
    mode === "create" ? magnetClientCreateSchema : magnetClientPatchSchema;

  const buildDefaults = (c: ClientWithProject | null): FormShape =>
    c
      ? {
          client_name: c.client_name,
          business_name: c.business_name,
          services: c.services,
          client_drive: c.client_drive,
          client_sheet: c.client_sheet,
          website: c.website,
          ga_id: c.ga_id,
          swydo_dasboard_link: c.swydo_dasboard_link,
          geogrids: c.geogrids,
          ghl_location_id: c.ghl_location_id,
          fb_account_id: c.fb_account_id,
          google_ads_id: c.google_ads_id,
          lsa_customer_id: c.lsa_customer_id,
          geogrid_links: c.geogrid_links,
          review_link: c.review_link,
          client_status: c.client_status ?? false,
          advice_local_link: c.advice_local_link,
        }
      : { client_status: false };

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormShape>({
    resolver: zodResolver(schema) as never,
    defaultValues: buildDefaults(client),
  });

  // Reset whenever the underlying record (or mode) changes.
  useEffect(() => {
    reset(buildDefaults(client));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client?.id, mode]);

  const status = watch("client_status");

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const onDelete = async () => {
    if (!client) return;
    setDeleting(true);
    try {
      await deleteClient(client.id);
      toast.success("Client deleted");
      onDeleted?.(client.id);
      setConfirmOpen(false);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeleting(false);
    }
  };

  const onSubmit = handleSubmit(async (values) => {
    try {
      const saved =
        mode === "create"
          ? await createClient(values)
          : await updateClient(client!.id, values);
      toast.success(mode === "create" ? "Client created" : "Saved");
      onSaved(saved);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    }
  });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-[720px] overflow-y-auto"
      >
        <SheetHeader>
          <SheetTitle>
            {mode === "create"
              ? "New client"
              : client?.business_name ?? "Edit client"}
          </SheetTitle>
          <SheetDescription>
            {mode === "create"
              ? "Add a client to the magnet DB. Only Business name is required."
              : `Magnet client #${client?.id}`}
          </SheetDescription>
        </SheetHeader>

        <form onSubmit={onSubmit} className="mt-6 space-y-8 px-4 pb-6">
          {/* Identity */}
          <section className="space-y-3">
            <h3 className="text-[13px] font-semibold tracking-tight">
              Identity
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <TextField
                name="business_name"
                label="Business name (required)"
                register={register}
                errors={errors}
              />
              <TextField
                name="client_name"
                label="Client name"
                register={register}
                errors={errors}
              />
              <TextField
                name="services"
                label="Services"
                full
                register={register}
                errors={errors}
              />
              <TextField
                name="website"
                label="Website"
                full
                register={register}
                errors={errors}
              />
              <div className="col-span-2 flex items-center justify-between rounded-md border border-border/60 px-3 py-2">
                <div>
                  <Label className="text-[13px]">Status</Label>
                  <p className="text-[11px] text-muted-foreground">
                    Active clients appear in analytics summaries.
                  </p>
                </div>
                <Switch
                  checked={!!status}
                  onCheckedChange={(v) =>
                    setValue("client_status", v, { shouldDirty: true })
                  }
                />
              </div>
            </div>
          </section>

          {/* Platform IDs */}
          <section className="space-y-3">
            <h3 className="text-[13px] font-semibold tracking-tight">
              Platform IDs
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <TextField name="ga_id" label="GA ID" register={register} errors={errors} />
              <TextField
                name="google_ads_id"
                label="Google Ads ID"
                register={register}
                errors={errors}
              />
              <TextField
                name="fb_account_id"
                label="Facebook Account ID"
                register={register}
                errors={errors}
              />
              <TextField
                name="ghl_location_id"
                label="GHL Location ID"
                register={register}
                errors={errors}
              />
              <div className="col-span-2">
                <TextField
                  name="lsa_customer_id"
                  label="LSA Customer ID"
                  full
                  register={register}
                  errors={errors}
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Multiple LSA accounts? Separate IDs with commas (e.g.{" "}
                  <code className="font-mono">1705360921,1234567890</code>).
                </p>
              </div>
            </div>
          </section>

          {/* Links & dashboards */}
          <section className="space-y-3">
            <h3 className="text-[13px] font-semibold tracking-tight">
              Links &amp; dashboards
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <TextField
                name="client_drive"
                label="Client Drive"
                full
                register={register}
                errors={errors}
              />
              <TextField
                name="client_sheet"
                label="Client Sheet"
                full
                register={register}
                errors={errors}
              />
              <TextField
                name="swydo_dasboard_link"
                label="Swydo dashboard"
                full
                register={register}
                errors={errors}
              />
              <TextField
                name="geogrids"
                label="Geogrids"
                full
                register={register}
                errors={errors}
              />
              <div className="col-span-2">
                <Label
                  htmlFor="geogrid_links"
                  className="text-[12px] text-muted-foreground"
                >
                  Geogrid links{" "}
                  <span className="text-[11px] text-muted-foreground/70">
                    (JSON format)
                  </span>
                </Label>
                <Textarea
                  id="geogrid_links"
                  {...register("geogrid_links")}
                  rows={6}
                  spellCheck={false}
                  placeholder={`{\n  "1455 E University Dr, Mesa, AZ 85203": "https://share.seoutils.app/gb/..."\n}`}
                  className="mt-1 font-mono text-[12px] leading-relaxed"
                />
                {errors.geogrid_links && (
                  <p className="mt-1 text-[11px] text-rose-500">
                    {String(errors.geogrid_links.message ?? "")}
                  </p>
                )}
              </div>
              <TextField
                name="review_link"
                label="Review link"
                full
                register={register}
                errors={errors}
              />
              <TextField
                name="advice_local_link"
                label="AdviceLocal link"
                full
                register={register}
                errors={errors}
              />
            </div>
          </section>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/60">
            <div>
              {mode === "edit" && client && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmOpen(true)}
                  disabled={isSubmitting || deleting}
                  className="text-rose-500 hover:bg-rose-500/10 hover:text-rose-500 gap-1.5"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={isSubmitting || deleting}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSubmitting || deleting}>
                {isSubmitting && (
                  <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                )}
                {mode === "create" ? "Create" : "Save"}
              </Button>
            </div>
          </div>
        </form>

        <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete this client?</AlertDialogTitle>
              <AlertDialogDescription>
                This permanently removes{" "}
                <span className="font-medium text-foreground">
                  {client?.business_name ?? client?.client_name ?? `client #${client?.id}`}
                </span>{" "}
                from the magnet database. Any project linked to it will be
                unlinked. This cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={(e) => {
                  e.preventDefault();
                  void onDelete();
                }}
                disabled={deleting}
                className="bg-rose-500 text-white hover:bg-rose-500/90 focus-visible:ring-rose-500/40"
              >
                {deleting && (
                  <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                )}
                Delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </SheetContent>
    </Sheet>
  );
}
