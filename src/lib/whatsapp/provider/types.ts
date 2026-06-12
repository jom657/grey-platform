export type WhatsappConnectionStatus = "DISCONNECTED" | "QR_PENDING" | "CONNECTED";

export interface WhatsappProvider {
  /**
   * Send a text message to a group (identified by JID, e.g. `12345-1684@g.us`).
   * `mentions` should be an array of plain phone numbers (no @ suffix) for
   * any @-mention to be highlighted in the recipient's WhatsApp.
   */
  sendTextToGroup(input: {
    groupJid: string;
    body: string;
    mentions?: string[];
  }): Promise<{ messageId: string }>;

  /** Return the current set of groups the business number is a member of. */
  getGroups(): Promise<Array<{ jid: string; name: string }>>;

  /** Return the participant list of a specific group. */
  getGroupParticipants(
    groupJid: string
  ): Promise<Array<{ jid: string; name: string; phone: string }>>;

  /**
   * Send a media file (image or document) to a group. The provider is
   * given the file's raw bytes and is responsible for whatever transport
   * the underlying service expects (URL upload, base64, multipart).
   */
  sendMediaToGroup(input: {
    groupJid: string;
    kind: "image" | "document";
    mimeType: string;
    filename: string;
    bytes: Buffer;
    caption?: string;
    mentions?: string[];
  }): Promise<{ messageId: string }>;

  /**
   * Send an emoji reaction to an existing message. Used for the
   * pin-from-MagnetOS flow (📌 → task creation). Implementations should
   * resolve void on success and throw on failure.
   */
  sendReaction(input: {
    groupJid: string;
    messageId: string;
    emoji: string;
  }): Promise<void>;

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
