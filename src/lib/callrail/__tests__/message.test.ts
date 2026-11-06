import { formatLeadMessage } from "../message";
import type { CallrailCall } from "../parse";

const call: CallrailCall = {
  id: "CAL1",
  companyId: "COM1",
  direction: "inbound",
  answered: true,
  voicemail: false,
  customerName: "Pat Smith",
  customerPhone: "+15551234567",
  source: "Google Ads",
  startTime: "2026-11-10T14:05:00.000-05:00",
  recordingPlayer: "https://rec.example/1",
};

it("uses the exact format", () => {
  expect(formatLeadMessage(call)).toBe(
    [
      "New call lead",
      "Name: Pat Smith",
      "Phone: +15551234567",
      "Source: Google Ads",
      "Time: Nov 10, 2:05 PM",
      "Recording: https://rec.example/1",
    ].join("\n"),
  );
});

it("formats the local time from the call's own offset", () => {
  const text = formatLeadMessage({ ...call, startTime: "2026-11-10T14:05:00.000-05:00" });
  expect(text).toContain("Nov 10, 2:05 PM");
});

it("doesn't shift a time near midnight into another day", () => {
  const text = formatLeadMessage({ ...call, startTime: "2026-11-30T23:30:00-08:00" });
  expect(text).toContain("Nov 30, 11:30 PM");
});

it("handles noon and midnight", () => {
  expect(formatLeadMessage({ ...call, startTime: "2026-01-02T12:00:00Z" })).toContain("Jan 2, 12:00 PM");
  expect(formatLeadMessage({ ...call, startTime: "2026-01-02T00:07:00Z" })).toContain("Jan 2, 12:07 AM");
});

it("marks a missed call and a voicemail", () => {
  expect(formatLeadMessage({ ...call, answered: false })).toMatch(/^Missed call lead\n/);
  expect(formatLeadMessage({ ...call, answered: false, voicemail: true })).toMatch(/^Voicemail lead\n/);
});

it("treats an unknown answered state as a normal lead", () => {
  expect(formatLeadMessage({ ...call, answered: null })).toMatch(/^New call lead\n/);
});

it("leaves out empty fields rather than printing null", () => {
  const text = formatLeadMessage({ ...call, customerName: null, recordingPlayer: null });
  expect(text).not.toMatch(/null|undefined/);
  expect(text).not.toContain("Name:");
  expect(text).not.toContain("Recording:");
});

it("never mentions MagnetOS or Magnet Marketing", () => {
  expect(formatLeadMessage(call)).not.toMatch(/magnet/i);
});
