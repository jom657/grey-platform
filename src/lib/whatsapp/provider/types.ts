export type WhatsappConnectionStatus = "DISCONNECTED" | "QR_PENDING" | "CONNECTED";

export interface WhatsappProvider {
  /** Send a text message to a group (identified by JID, e.g. `12345-1684@g.us`). */
  sendTextToGroup(input: { groupJid: string; body: string }): Promise<{ messageId: string }>;

  /** Return the current set of groups the business number is a member of. */
  getGroups(): Promise<Array<{ jid: string; name: string }>>;

  /** Current connection state from this provider's perspective. */
  getConnectionStatus(): Promise<WhatsappConnectionStatus>;

  /**
   * Return a base64 PNG QR code for pairing the business phone, or null
   * if the provider is already paired and no QR is needed.
   */
  getPairingQr(): Promise<{ qrPng: string } | null>;

  /** Tear down the active session. After this, getConnectionStatus() returns DISCONNECTED. */
  disconnect(): Promise<void>;
}
