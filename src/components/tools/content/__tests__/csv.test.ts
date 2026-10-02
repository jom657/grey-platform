import { toCsv, fileSlug } from "../csv";

it("quotes cells with commas, quotes and newlines", () => {
  expect(toCsv([["a", 'say "hi"', "x,y", null, 7], ["line\nbreak"]])).toBe('a,"say ""hi""","x,y",,7\r\n"line\nbreak"');
});

it("makes safe file names", () => {
  expect(fileSlug("Believe Plumbing/Big Red Plumbing.")).toBe("believe-plumbing-big-red-plumbing");
  expect(fileSlug("!!!")).toBe("export");
});
