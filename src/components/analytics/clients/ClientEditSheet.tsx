"use client";

import { ClientCallrailSection } from "./ClientCallrailSection";
import { DataSourcesCard } from "@/components/clients/DataSourcesCard";
import { useEffect, useState } from "react";
import {
  useForm,
  type UseFormRegister,
  type FieldErrors,
  type Path,
} from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import {
  Building2,
  Contact as ContactIcon,
  Database,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  StickyNote,
  CalendarDays,
  Trash2,
} from "lucide-react";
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
import { cn } from "@/lib/utils";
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
  clientAccountPatchSchema,
  clientAccountCreateSchema,
  type ClientAccountPatch,
} from "@/lib/clients/schema";
import { portalClientCreateSchema, portalClientPatchSchema } from "@/lib/clients/portal-schema";
import { createPortalClient, updatePortalClient } from "@/actions/portal-clients";
import { clientsFeatureVisible, type ClientsHost } from "./clients-page-config";
import {
  updateClientAccount,
  createClientAccount,
  setClientAgency,
  deleteClientAccount,
  type ClientAccountWithProject,
} from "@/actions/clients";

type Mode = "edit" | "create";
// Create mode also takes the first GBP / LSA ids; edit mode never sends them.
type FormShape = ClientAccountPatch & { lsaCustomerId?: string | null; gbpLocationIds?: string | null };

const FORM_ID = "client-edit-form";

function initials(name?: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// Card section with an icon-led header.
function Section({
  icon: Icon,
  title,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-border/60 bg-card/40 p-4">
      <div className="mb-3.5 flex items-center gap-2">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 ring-1 ring-inset ring-primary/20">
          <Icon className="h-3.5 w-3.5 text-primary" />
        </div>
        <h3 className="text-[13px] font-semibold tracking-tight">{title}</h3>
      </div>
      {children}
    </section>
  );
}

// Defined at module scope — stable identity, won't remount inputs on re-render.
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
      <Label
        htmlFor={String(name)}
        className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70"
      >
        {label}
      </Label>
      <Input id={String(name)} {...register(name)} className="mt-1.5 h-9" />
      {error && (
        <p className="mt-1 text-[11px] text-rose-500">
          {String(error.message ?? "")}
        </p>
      )}
    </div>
  );
}

function ReadOnlyIds({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70">{label}</p>
      <p className="mt-1.5 flex min-h-9 items-center rounded-md border border-border/60 bg-muted/40 px-3 font-mono text-[12px] text-foreground/80 break-all">
        {value || <span className="font-sans text-muted-foreground">None</span>}
      </p>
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
  agencies = [],
  defaultAgencyId = null,
  host = "team",
}: {
  agencies?: { id: string; name: string; kind: "HOUSE" | "WHITE_LABEL" }[];
  defaultAgencyId?: string | null;
  /** Portal: the agency edits only the pick-only portal fields; everything else is hidden. */
  host?: ClientsHost;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: Mode;
  client: ClientAccountWithProject | null;
  onSaved: (saved: ClientAccountWithProject) => void;
  onDeleted?: (id: string) => void;
}) {
  const portal = host === "portal";
  const schema = portal
    ? mode === "create"
      ? portalClientCreateSchema
      : portalClientPatchSchema
    : mode === "create"
      ? clientAccountCreateSchema.omit({ agencyId: true })
      : clientAccountPatchSchema;

  const buildDefaults = (c: ClientAccountWithProject | null): FormShape =>
    c
      ? {
          businessName: c.businessName,
          website: c.website,
          status: c.status,
          contactName: c.contactName,
          contactEmail: c.contactEmail,
          phone: c.phone,
          address: c.address,
          serviceArea: c.serviceArea,
          gaId: c.gaId,
          googleAdsId: c.googleAdsId,
          fbAccountId: c.fbAccountId,
          ghlLocationId: c.ghlLocationId,
          services: c.services,
          clientDrive: c.clientDrive,
          clientSheet: c.clientSheet,
          swydoDashboardLink: c.swydoDashboardLink,
          geogrids: c.geogrids,
          geogridLinks: c.geogridLinks,
          reviewLink: c.reviewLink,
          adviceLocalLink: c.adviceLocalLink,
          reportDay: c.reportDay,
          notes: c.notes,
        }
      : { status: "ACTIVE" };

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

  useEffect(() => {
    reset(buildDefaults(client));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client?.id, mode]);

  const status = watch("status");
  // GBP / LSA ids as stored, shown read-only in edit mode (the Data sources card edits them).
  const [linkedIds, setLinkedIds] = useState<{ GOOGLE_ADS: string | null; GOOGLE_GBP: string | null }>({
    GOOGLE_ADS: client?.lsaCustomerId ?? null,
    GOOGLE_GBP: client?.gbpLocationIds ?? null,
  });
  useEffect(() => {
    setLinkedIds({ GOOGLE_ADS: client?.lsaCustomerId ?? null, GOOGLE_GBP: client?.gbpLocationIds ?? null });
  }, [client?.id, client?.lsaCustomerId, client?.gbpLocationIds]);
  // With several agencies, a new client needs a deliberate choice.
  const initialAgencyId =
    client?.agencyId ?? defaultAgencyId ?? (agencies.length === 1 ? agencies[0].id : "");
  const [agencyId, setAgencyId] = useState(initialAgencyId);
  useEffect(() => setAgencyId(initialAgencyId), [initialAgencyId, open]);
  const businessName = watch("businessName");

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const onDelete = async () => {
    if (!client || portal) return;
    setDeleting(true);
    try {
      await deleteClientAccount(client.id);
      toast.success("Client archived");
      onDeleted?.(client.id);
      setConfirmOpen(false);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Archive failed");
    } finally {
      setDeleting(false);
    }
  };

  const onSubmit = handleSubmit(async (values) => {
    if (!portal && !agencyId) {
      toast.error("Choose an agency");
      return;
    }
    try {
      let saved = portal
        ? mode === "create"
          ? await createPortalClient(values)
          : await updatePortalClient(client!.id, values)
        : mode === "create"
          ? await createClientAccount({ ...values, agencyId })
          : await updateClientAccount(client!.id, values);
      if (!portal && mode !== "create" && client && agencyId !== client.agencyId) {
        const target = agencies.find((a) => a.id === agencyId);
        const moved = window.confirm(
          `Move ${client.businessName} to ${target?.name}? Its logins and what the client receives change with the agency.`,
        );
        if (moved) saved = await setClientAgency(client.id, agencyId);
        else setAgencyId(client.agencyId);
      }
      toast.success(mode === "create" ? "Client created" : "Saved");
      onSaved(saved);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    }
  });

  const headerName =
    mode === "create" ? "New client" : businessName || client?.businessName || "Edit client";

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-[680px] p-0 flex flex-col gap-0"
      >
        {/* Header */}
        <div className="relative overflow-hidden border-b border-border/60 px-6 pt-6 pb-5">
          <div className="pointer-events-none absolute -top-16 -right-10 h-40 w-40 rounded-full bg-primary/10 blur-3xl" />
          <SheetHeader className="relative space-y-0 p-0 text-left">
            <div className="flex items-start gap-3.5">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/12 ring-1 ring-inset ring-primary/25 text-primary text-[15px] font-semibold">
                {mode === "create" ? (
                  <Plus className="h-5 w-5" />
                ) : (
                  initials(headerName)
                )}
              </div>
              <div className="min-w-0 flex-1">
                <SheetTitle className="text-[19px] font-bold tracking-tight leading-tight truncate">
                  {headerName}
                </SheetTitle>
                <SheetDescription className="mt-0.5 text-[12.5px]">
                  {portal
                    ? mode === "create"
                      ? "Only Business name is required."
                      : "Client details"
                    : mode === "create"
                    ? "Shared by Projects & Analytics. Only Business name is required."
                    : client?.magnetClientId != null
                      ? `Central client record · analytics id #${client.magnetClientId}`
                      : "Central client record"}
                </SheetDescription>
                {mode === "edit" && (
                  <span
                    className={cn(
                      "mt-2 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-medium uppercase tracking-wide ring-1 ring-inset",
                      status === "ACTIVE"
                        ? "bg-emerald-500/15 text-emerald-400 ring-emerald-500/25"
                        : "bg-rose-500/15 text-rose-400 ring-rose-500/25"
                    )}
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        status === "ACTIVE" ? "bg-emerald-400" : "bg-rose-400"
                      )}
                    />
                    {status === "ACTIVE" ? "Active" : "Cancelled"}
                  </span>
                )}
              </div>
            </div>
          </SheetHeader>
        </div>

        {/* Body */}
        <form
          id={FORM_ID}
          onSubmit={onSubmit}
          className="flex-1 overflow-y-auto px-6 py-5 space-y-4"
        >
          {/* Identity */}
          <Section icon={Building2} title="Identity">
            <div className="grid grid-cols-2 gap-3">
              <TextField
                name="businessName"
                label="Business name *"
                register={register}
                errors={errors}
              />
              <TextField name="website" label="Website" register={register} errors={errors} />
              {!portal && <TextField name="services" label="Services" full register={register} errors={errors} />}
              {clientsFeatureVisible(host, "agencyPicker") && (
              <div className="col-span-2 space-y-1.5">
                <Label htmlFor="client-agency" className="text-[13px] font-medium">
                  Agency
                </Label>
                <select
                  id="client-agency"
                  value={agencyId}
                  onChange={(e) => setAgencyId(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="" disabled>
                    Choose an agency
                  </option>
                  {agencies.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              )}
              <div className="col-span-2 mt-1 flex items-center justify-between rounded-xl border border-border/60 bg-background/30 px-3.5 py-2.5">
                <div>
                  <Label className="text-[13px] font-medium">{portal ? "Active / Cancelled" : "Active"}</Label>
                  <p className="text-[11px] text-muted-foreground">
                    {portal
                      ? "Cancelled clients are kept but left out of your summaries."
                      : "Active clients appear in analytics summaries."}
                  </p>
                </div>
                <Switch
                  checked={status === "ACTIVE"}
                  onCheckedChange={(v) =>
                    setValue("status", v ? "ACTIVE" : "ARCHIVED", { shouldDirty: true })
                  }
                />
              </div>
            </div>
          </Section>

          {/* Contact */}
          <Section icon={ContactIcon} title="Contact">
            <div className="grid grid-cols-2 gap-3">
              <TextField name="contactName" label="Contact name" register={register} errors={errors} />
              <TextField name="contactEmail" label="Contact email" register={register} errors={errors} />
              <TextField name="phone" label="Phone" register={register} errors={errors} />
              <TextField name="serviceArea" label="Service area" register={register} errors={errors} />
              <TextField name="address" label="Address" full register={register} errors={errors} />
            </div>
          </Section>

          {/* Platform IDs */}
          {!portal && (
          <Section icon={KeyRound} title="Platform IDs">
            <div className="grid grid-cols-2 gap-3">
              <TextField name="gaId" label="GA ID" register={register} errors={errors} />
              <TextField name="googleAdsId" label="Google Ads ID" register={register} errors={errors} />
              <TextField name="fbAccountId" label="Facebook Account ID" register={register} errors={errors} />
              <TextField name="ghlLocationId" label="GHL Location ID" register={register} errors={errors} />
              {mode === "create" ? (
                <>
              <div className="col-span-2">
                <TextField name="lsaCustomerId" label="LSA Customer ID" full register={register} errors={errors} />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Multiple LSA accounts? Separate IDs with commas (e.g.{" "}
                  <code className="font-mono">1705360921,1234567890</code>).
                </p>
              </div>
              <div className="col-span-2">
                <TextField name="gbpLocationIds" label="GBP Location ID" full register={register} errors={errors} />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Google Business Profile location id (from the location&apos;s
                  URL / Business Profile Manager). This links the client to their
                  Google reviews in GBP Automation and also powers GBP analytics.
                  Multiple branches? Separate
                  with commas (e.g.{" "}
                  <code className="font-mono">12345678901234567890,accounts/…/locations/…</code>).
                </p>
              </div>
                </>
              ) : (
                <div className="col-span-2 grid grid-cols-2 gap-3">
                  <ReadOnlyIds label="LSA Customer ID" value={linkedIds.GOOGLE_ADS} />
                  <ReadOnlyIds label="GBP Location ID" value={linkedIds.GOOGLE_GBP} />
                  <p className="col-span-2 text-[11px] text-muted-foreground">
                    Manage these in Data sources below: it checks that no other client already uses an id.
                  </p>
                </div>
              )}
            </div>
          </Section>
          )}

          {mode === "edit" && client && (
            <Section icon={Database} title="Data sources">
              <DataSourcesCard
                host={host}
                clientAccountId={client.id}
                onIdsChanged={(service, ids) => {
                  // Display only: Save never sends these ids (the card is their only editor).
                  if (service === "GOOGLE_GBP" || service === "GOOGLE_ADS") {
                    setLinkedIds((v) => ({ ...v, [service]: ids.join(",") || null }));
                  }
                }}
              />
            </Section>
          )}

          {clientsFeatureVisible(host, "callrail") && mode !== "create" && client?.agency.kind === "WHITE_LABEL" && (
            <Section icon={KeyRound} title="CallRail">
              <ClientCallrailSection
                clientAccountId={client.id}
                companyId={client.callrailCompanyId}
                leadsEnabled={!!client.callrailLeadsEnabledAt}
              />
            </Section>
          )}

          {/* Links & dashboards */}
          {!portal && (<>
          <Section icon={Link2} title="Links & dashboards">
            <div className="grid grid-cols-2 gap-3">
              <TextField name="clientDrive" label="Client Drive" full register={register} errors={errors} />
              <TextField name="clientSheet" label="Client Sheet" full register={register} errors={errors} />
              <TextField name="swydoDashboardLink" label="Swydo dashboard" full register={register} errors={errors} />
              <TextField name="geogrids" label="Geogrids" full register={register} errors={errors} />
              <div className="col-span-2">
                <Label
                  htmlFor="geogridLinks"
                  className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70"
                >
                  Geogrid links{" "}
                  <span className="normal-case text-[10.5px] text-muted-foreground/60">
                    (JSON)
                  </span>
                </Label>
                <Textarea
                  id="geogridLinks"
                  {...register("geogridLinks")}
                  rows={5}
                  spellCheck={false}
                  placeholder={`{\n  "1455 E University Dr, Mesa, AZ 85203": "https://share.seoutils.app/gb/..."\n}`}
                  className="mt-1.5 font-mono text-[12px] leading-relaxed"
                />
                {errors.geogridLinks && (
                  <p className="mt-1 text-[11px] text-rose-500">
                    {String(errors.geogridLinks.message ?? "")}
                  </p>
                )}
              </div>
              <TextField name="reviewLink" label="Review link" full register={register} errors={errors} />
              <TextField name="adviceLocalLink" label="AdviceLocal link" full register={register} errors={errors} />
            </div>
          </Section>

          <Section icon={CalendarDays} title="Reporting">
            <div className="space-y-1.5">
              <Label htmlFor="reportDay">Reporting day</Label>
              <Input
                id="reportDay"
                type="number"
                min={1}
                max={31}
                step={1}
                placeholder="18"
                className="w-28"
                {...register("reportDay", { setValueAs: (v) => (v === "" || v == null ? null : Number(v)) })}
              />
              <p className="text-xs text-muted-foreground">Day of the month this client&apos;s report goes out.</p>
            </div>
          </Section>

          {/* Notes */}
          <Section icon={StickyNote} title="Notes">
            <Textarea
              id="notes"
              {...register("notes")}
              rows={4}
              placeholder="Internal notes about this client…"
              className="text-[13px] leading-relaxed"
            />
          </Section>
          </>)}
        </form>

        {/* Sticky footer */}
        <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-card/50 px-6 py-3.5 backdrop-blur">
          <div>
            {clientsFeatureVisible(host, "delete") && mode === "edit" && client && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setConfirmOpen(true)}
                disabled={isSubmitting || deleting}
                className="text-rose-500 hover:bg-rose-500/10 hover:text-rose-500 gap-1.5"
              >
                <Trash2 className="h-3.5 w-3.5" /> Archive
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
            <Button type="submit" form={FORM_ID} disabled={isSubmitting || deleting}>
              {isSubmitting && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
              {mode === "create" ? "Create client" : "Save changes"}
            </Button>
          </div>
        </div>

        <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Archive this client?</AlertDialogTitle>
              <AlertDialogDescription>
                This archives{" "}
                <span className="font-medium text-foreground">
                  {client?.businessName ?? "this client"}
                </span>{" "}
                and cancels its projects. Nothing is deleted: set the client back
                to Active to restore it. Analytics history in the warehouse is
                left untouched.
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
                {deleting && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                Archive
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </SheetContent>
    </Sheet>
  );
}
