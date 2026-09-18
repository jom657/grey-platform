export type LeadRating = "GOOD" | "BAD";

export type LeadRecord = {
  googleLeadId: string;
  resourceName: string;
  leadType: string; // "MESSAGE" | "PHONE_CALL" | ...
  leadStatus: string;
  contactName: string | null;
  phone: string | null;
  categoryId: string | null;
  serviceId: string | null;
  createdAt: string | null; // ISO-ish from creation_date_time
  leadCharged: boolean | null; // Google billed this lead
  creditState: string | null; // credit_details.credit_state (dispute progress)
  note: string | null; // note.description (read-only)
};

export type ConversationEntry = {
  googleConversationId: string;
  leadResourceName: string;
  channel: string; // "MESSAGE" | "PHONE_CALL" | ...
  participantType: string; // "ADVERTISER" | "CONSUMER"
  eventAt: string | null;
  text: string | null;
  callRecordingUrl: string | null; // PHONE_CALL only
  callDurationMillis: number | null; // PHONE_CALL only
};
