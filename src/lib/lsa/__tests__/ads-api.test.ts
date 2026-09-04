import {
  GADS_API_VERSION,
  leadResourceName,
  buildLeadsQuery,
  buildConversationsQuery,
  parseLeadRow,
  parseConversationRow,
  isAdsReplyConfigured,
} from "@/lib/lsa/ads-api";

describe("ads-api pure helpers", () => {
  it("pins v22", () => {
    expect(GADS_API_VERSION).toBe("v22");
  });

  it("builds a lead resource name", () => {
    expect(leadResourceName("1234567890", "999")).toBe(
      "customers/1234567890/localServicesLeads/999"
    );
  });

  it("builds a leads GAQL query filtered to a window", () => {
    const q = buildLeadsQuery(7);
    expect(q).toContain("FROM local_services_lead");
    expect(q).toContain("local_services_lead.lead_type");
    expect(q).toMatch(/DURING LAST_7_DAYS|creation_date_time/);
  });

  it("builds a conversations GAQL query scoped to a lead", () => {
    const q = buildConversationsQuery("customers/1/localServicesLeads/5");
    expect(q).toContain("FROM local_services_lead_conversation");
    expect(q).toContain("customers/1/localServicesLeads/5");
  });

  it("parses a lead row", () => {
    const row = {
      localServicesLead: {
        resourceName: "customers/1/localServicesLeads/5",
        id: "5",
        leadType: "MESSAGE",
        leadStatus: "NEW",
        categoryId: "xcat",
        serviceId: "xsvc",
        creationDateTime: "2026-09-05 10:00:00",
        contactDetails: { consumerName: "Jane", phoneNumber: "+15551234" },
      },
    };
    const parsed = parseLeadRow(row);
    expect(parsed.googleLeadId).toBe("5");
    expect(parsed.leadType).toBe("MESSAGE");
    expect(parsed.contactName).toBe("Jane");
    expect(parsed.phone).toBe("+15551234");
    expect(parsed.resourceName).toBe("customers/1/localServicesLeads/5");
  });

  it("parses a conversation row", () => {
    const row = {
      localServicesLeadConversation: {
        id: "77",
        localServicesLead: "customers/1/localServicesLeads/5",
        conversationChannel: "MESSAGE",
        participantType: "CONSUMER",
        eventDateTime: "2026-09-05 10:01:00",
        messageDetails: { text: "Are you available?" },
      },
    };
    const parsed = parseConversationRow(row);
    expect(parsed.googleConversationId).toBe("77");
    expect(parsed.participantType).toBe("CONSUMER");
    expect(parsed.text).toBe("Are you available?");
  });

  it("reports not configured when the developer token is absent", () => {
    const prev = process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
    delete process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
    expect(isAdsReplyConfigured()).toBe(false);
    if (prev) process.env.GOOGLE_ADS_DEVELOPER_TOKEN = prev;
  });
});
