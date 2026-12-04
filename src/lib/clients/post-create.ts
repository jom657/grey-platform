// What every new client gets right after its row commits: a Vaultwarden collection and a
// Drive folder, both best-effort and queued. Shared by createClientAccount and the Add
// clients flow so there is one copy. The Drive and Vault senders obey OUTBOUND_MODE.
import { enqueueVaultCollection } from "@/lib/vault/queue";
import { queueClientDriveFolder } from "@/lib/agencies/drive-folders";

export function afterClientCreated(clientAccountId: string): void {
  void enqueueVaultCollection(clientAccountId);
  queueClientDriveFolder(clientAccountId);
}
