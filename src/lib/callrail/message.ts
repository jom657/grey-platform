import type { CallrailCall } from "./parse";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * CallRail gives the time with the client's own offset. Read the digits as they
 * are: converting through Date would show the server's timezone instead.
 */
function localTime(iso: string): string {
  const m = iso.match(/^\d{4}-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return iso;
  const hour = Number(m[3]);
  return `${MONTHS[Number(m[1]) - 1]} ${Number(m[2])}, ${hour % 12 || 12}:${m[4]} ${hour < 12 ? "AM" : "PM"}`;
}

function heading(call: CallrailCall): string {
  if (call.voicemail) return "Voicemail lead";
  if (call.answered === false) return "Missed call lead";
  return "New call lead";
}

/** Goes to the client's group from the agency's number, so no MagnetOS wording. */
export function formatLeadMessage(call: CallrailCall): string {
  const lines = [
    heading(call),
    call.customerName && `Name: ${call.customerName}`,
    call.customerPhone && `Phone: ${call.customerPhone}`,
    call.source && `Source: ${call.source}`,
    `Time: ${localTime(call.startTime)}`,
    call.recordingPlayer && `Recording: ${call.recordingPlayer}`,
  ];
  return lines.filter(Boolean).join("\n");
}
