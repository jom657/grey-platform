import { filterFiles, folderState, groupByFolder, toggleFolder, toggleAll } from "../source-picker-utils";
import type { SourceFile } from "@/lib/video-editor/sources";

const f = (id: string, name: string, kind: SourceFile["kind"], folder = "", sizeBytes = 100): SourceFile => ({
  driveFileId: id,
  name,
  mimeType: kind === "VIDEO" ? "video/mp4" : kind === "IMAGE" ? "image/jpeg" : "audio/wav",
  sizeBytes,
  kind,
  folder,
});
const files = [
  f("a", "Bryce LIVE.mp4", "VIDEO"),
  f("b", "1_COMBO-1.wav", "AUDIO", "Audio"),
  f("c", "Live-Mix.wav", "AUDIO", "Audio"),
  f("d", "AI Baby 1.mp4", "VIDEO", "Edited Videos"),
  f("e", "roof.jpg", "IMAGE", "Edited Videos"),
];

it("groups by folder, top-level first, keeping order", () => {
  expect(groupByFolder(files).map((g) => [g.folder, g.files.map((x) => x.driveFileId)])).toEqual([
    ["", ["a"]],
    ["Audio", ["b", "c"]],
    ["Edited Videos", ["d", "e"]],
  ]);
});

it("filters by name (case-insensitive) and by kind", () => {
  expect(filterFiles(files, "live", null).map((x) => x.driveFileId)).toEqual(["a", "c"]);
  expect(filterFiles(files, "", "AUDIO").map((x) => x.driveFileId)).toEqual(["b", "c"]);
  expect(filterFiles(files, "  MIX ", "AUDIO").map((x) => x.driveFileId)).toEqual(["c"]);
  expect(filterFiles(files, "edited", null).map((x) => x.driveFileId)).toEqual(["d", "e"]); // folder name matches too
});

it("reports a folder as all / some / none selected", () => {
  const audio = files.filter((x) => x.folder === "Audio");
  expect(folderState(audio, new Set(["b", "c"]))).toBe("all");
  expect(folderState(audio, new Set(["b"]))).toBe("some");
  expect(folderState(audio, new Set(["a"]))).toBe("none");
});

it("toggles a whole folder: selects all unless all are already selected", () => {
  const audio = files.filter((x) => x.folder === "Audio");
  expect([...toggleFolder(audio, new Set(["b", "a"]))].sort()).toEqual(["a", "b", "c"]);
  expect([...toggleFolder(audio, new Set(["a", "b", "c"]))].sort()).toEqual(["a"]);
});

it("select all / clear only touch the files currently shown", () => {
  const shown = filterFiles(files, "", "AUDIO");
  expect([...toggleAll(shown, new Set(["a"]), true)].sort()).toEqual(["a", "b", "c"]);
  expect([...toggleAll(shown, new Set(["a", "b", "c"]), false)].sort()).toEqual(["a"]);
});
