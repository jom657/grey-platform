"use client";

// Preset select for the New video dialog. Each option has an info icon that shows,
// on hover, what the preset makes, what to give it and its format. The chosen
// preset's summary stays visible under the field (touch screens have no hover).
import { Info } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { describePreset } from "@/lib/video-editor/presets-shared";
import type { PresetRow } from "./PresetsPanel";

function PresetDetails({ preset }: { preset: PresetRow }) {
  const d = describePreset(preset);
  return (
    <div className="space-y-2 text-left">
      <p className="text-[13px] font-semibold">{preset.name}</p>
      <p className="text-[12.5px] leading-relaxed opacity-90">{d.makes}</p>
      <p className="text-[12.5px] leading-relaxed">
        <span className="font-semibold">You give it: </span>
        <span className="opacity-90">{d.give}</span>
      </p>
      <ul className="flex flex-wrap gap-1">
        {d.format.map((f) => (
          <li key={f} className="rounded-md bg-background/15 px-1.5 py-0.5 text-[11.5px]">
            {f}
          </li>
        ))}
      </ul>
      {d.instructions && <p className="line-clamp-5 border-t border-background/20 pt-2 text-[12px] leading-relaxed opacity-80">{d.instructions}</p>}
    </div>
  );
}

export function PresetPicker({ presets, value, onChange }: { presets: PresetRow[]; value: string; onChange: (id: string) => void }) {
  const selected = presets.find((p) => p.id === value) ?? null;
  const summary = selected ? describePreset(selected) : null;
  return (
    <div className="space-y-1.5">
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="w-full">
          <SelectValue placeholder="Pick a preset" />
        </SelectTrigger>
        <SelectContent>
          {presets.map((p) => (
            <SelectItem
              key={p.id}
              value={p.id}
              aside={
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      role="img"
                      aria-label={`About ${p.name}`}
                      tabIndex={-1}
                      className="ml-auto flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                    >
                      <Info className="h-3.5 w-3.5" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="right" align="start" sideOffset={14} className="max-w-[300px] p-3">
                    <PresetDetails preset={p} />
                  </TooltipContent>
                </Tooltip>
              }
            >
              {p.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {summary && (
        <p className="text-[12px] leading-relaxed text-muted-foreground">
          {summary.makes} <span className="text-foreground/80">You give it: {summary.give}</span>
        </p>
      )}
    </div>
  );
}
