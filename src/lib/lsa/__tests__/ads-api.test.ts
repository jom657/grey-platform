import {
  GADS_API_VERSION,
  adsErrorMessage,
  leadResourceName,
  buildLeadsQuery,
  buildConversationsQuery,
  parseLeadRow,
  parseConversationRow,
  isAdsReplyConfigured,
  normCustomerId,
} from "@/lib/lsa/ads-api";

describe("normCustomerId", () => {
  it("strips dashes and spaces so dashed magnet ids don't 400 the API", () => {
    expect(normCustomerId("439-351-0294")).toBe("4393510294");
    expect(normCustomerId("550 759 9435")).toBe("5507599435");
  });
  it("leaves already-numeric ids unchanged", () => {
    expect(normCustomerId("9827197233")).toBe("9827197233");
  });
  it("is applied when building a lead resource name", () => {
    expect(leadResourceName("439-351-0294", "5")).toBe(
      "customers/4393510294/localServicesLeads/5"
    );
  });
});

describe("ads-api pure helpers", () => {
  it("pins v25", () => {
    expect(GADS_API_VERSION).toBe("v25");
  });

  it("reads Google's error code + message out of a GoogleAdsFailure body", () => {
    const body = JSON.stringify({
      error: {
        code: 400,
        message: "Request contains an invalid argument.",
        details: [
          {
            errors: [
              {
                errorCode: { requestError: "UNSUPPORTED_VERSION" },
                message: "Version v22 is deprecated. Requests to this version will be blocked.",
              },
            ],
          },
        ],
      },
    });
    expect(adsErrorMessage("Google Ads search", 400, body)).toBe(
      "Google Ads search 400: UNSUPPORTED_VERSION — Version v22 is deprecated. Requests to this version will be blocked."
    );
    expect(adsErrorMessage("x", 502, "Bad gateway")).toBe("x 502: Bad gateway");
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
    expect(q).toMatch(/BETWEEN '\d{4}-\d{2}-\d{2}' AND '\d{4}-\d{2}-\d{2}'/);
  });

  it("window includes leads created today (upper bound not truncated to midnight)", () => {
    // Google reads `... AND 'YYYY-MM-DD'` as `<= that date 00:00:00`, so the
    // upper bound must be TOMORROW or today's intraday leads are excluded.
    const q = buildLeadsQuery(3);
    const today = new Date().toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    expect(q).toContain(`AND '${tomorrow}'`);
    expect(q).not.toContain(`AND '${today}'`);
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
    // contact_details (whole object) is parsed — phone is populated by Google;
    // consumerName appears on some leads.
    expect(parsed.contactName).toBe("Jane");
    expect(parsed.phone).toBe("+15551234");
    expect(parsed.resourceName).toBe("customers/1/localServicesLeads/5");
  });

  it("parses a lead row with no contact details (nulls)", () => {
    const parsed = parseLeadRow({
      localServicesLead: { id: "6", leadType: "MESSAGE" },
    });
    expect(parsed.contactName).toBeNull();
    expect(parsed.phone).toBeNull();
  });

  it("parses a conversation row", () => {
    const row = {
      localServicesLeadConversation: {
        id: "77",
        lead: "customers/1/localServicesLeads/5",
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
    expect(parsed.leadResourceName).toBe("customers/1/localServicesLeads/5");
    expect(parsed.callRecordingUrl).toBeNull();
    expect(parsed.callDurationMillis).toBeNull();
  });

  it("parses a phone-call conversation row (recording + duration)", () => {
    const parsed = parseConversationRow({
      localServicesLeadConversation: {
        id: "88",
        lead: "customers/1/localServicesLeads/6",
        conversationChannel: "PHONE_CALL",
        participantType: "CONSUMER",
        eventDateTime: "2026-09-09 10:31:46",
        phoneCallDetails: {
          callRecordingUrl: "https://ads.google.com/localservicesads/attachment/abc",
          callDurationMillis: "62911",
        },
      },
    });
    expect(parsed.callRecordingUrl).toBe(
      "https://ads.google.com/localservicesads/attachment/abc"
    );
    expect(parsed.callDurationMillis).toBe(62911);
    expect(parsed.text).toBeNull();
  });

  // There is no server-setting Ads login (Task B0): the only server settings are
  // the platform OAuth client (refreshes every agency's Ads login) and the
  // platform developer token. Each agency's own login is checked per call.
  describe("isAdsReplyConfigured", () => {
    const ENV_KEYS = [
      "PLATFORM_GOOGLE_CLIENT_ID",
      "PLATFORM_GOOGLE_CLIENT_SECRET",
      "PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN",
      "GOOGLE_ADS_DEVELOPER_TOKEN",
    ] as const;
    let saved: Record<string, string | undefined>;

    beforeEach(() => {
      saved = {};
      for (const key of ENV_KEYS) saved[key] = process.env[key];
      process.env.PLATFORM_GOOGLE_CLIENT_ID = "plat-id";
      process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "plat-secret";
    });

    afterEach(() => {
      for (const key of ENV_KEYS) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    });

    it("is false without the platform developer token (Magnet's old token is ignored)", () => {
      delete process.env.PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN;
      process.env.GOOGLE_ADS_DEVELOPER_TOKEN = "old-magnet-token";
      expect(isAdsReplyConfigured()).toBe(false);
    });

    it("is true with the platform OAuth client and developer token", () => {
      process.env.PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN = "test-dev-token";
      expect(isAdsReplyConfigured()).toBe(true);
    });

    it("is false without the platform OAuth client", () => {
      process.env.PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN = "test-dev-token";
      delete process.env.PLATFORM_GOOGLE_CLIENT_ID;
      expect(isAdsReplyConfigured()).toBe(false);
    });
  });
});
