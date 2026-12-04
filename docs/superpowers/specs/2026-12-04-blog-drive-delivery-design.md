# Blog delivery to the client's Drive folder (short design)

Approved direction: Jom, 2026-12-04 (format "Both", approach A).

## Why

Bryce's agencies (Agency SEO) have clients whose sites are not WordPress (Wix, Squarespace, custom). The Blog & Social automation can only publish to WordPress, so those clients get nothing. An approved post should land in the client's Drive folder, ready for the agency or client to read, comment on and paste into their own site builder.

## Goals

- Every approved post for a client with Drive delivery on gets its own folder in the client's `Blogs/` folder (`src/lib/provisioning/drive-layout.ts`) with:
  - a **Google Doc** of the post (title, meta description, body, photos inline), and
  - a **paste-ready HTML file** of the body (the same render the post's HTML download uses), and
  - an `images/` folder holding the featured image and every in-body photo/graphic (JPEG, 2048px max, metadata stripped like the WordPress upload). The HTML refers to them by file name.
- Folder name: `<YYYY-MM> <post title>`; files named from the post slug. Re-delivering the same post replaces the files in the same folder (same ids, so shared links never change), the way blog videos already do (`src/lib/blog/video/drive.ts`).
- Drive is one more publish destination in `publishBlogTargets` (`src/lib/blog/publish.ts`), next to WordPress and the social channels:
  - On automatically for a client with no WordPress login; an optional switch in Blog settings for a WordPress client ("Also save each post to the client's Drive").
  - Its own status (delivered / failed / not tried) feeds `rollupStatus`, so a failed Drive delivery makes the post PARTIAL or FAILED like any other destination, and the post panel gets a per-destination **Retry** for Drive.
  - Follows the existing rules unchanged: approval, auto-publish (`publishBlogPostEverywhere`), LOCAL posts never auto-publish.
- The post panel shows "Saved to Drive" with a link to the post's folder once delivered.

## Non-goals

- No change to how posts are written, validated or approved.
- No delivery for social posts (GBP / Facebook / Instagram keep their own channels).
- No agency approval screen in the portal (separate, later).
- No new Drive folders beyond the per-post folder inside the existing `Blogs/`.

## Anti-goals

- Nothing client-visible says "Magnet", "MagnetOS", "Reporting CEO" or "Agency SEO": not the Doc, the HTML, file names or file metadata. **Fix in this work:** the Word export writes `houseBrandName()` ("Magnet Marketing") as the document author (`src/lib/blog/export.ts:277`); the author becomes the agency's brand name (or empty), for every export, not just Drive.
- Never make files public: they inherit the client folder's existing view-only link sharing.
- Never duplicate files on retry.

## Constraints

- Drive uploads are outbound (`assertOutboundAllowed("drive", parentId)`): refused with `OUTBOUND_MODE=off`, allowed in `test` only for allowlisted folder ids, free in `live`. The guard stays at the send layer. Refused → that destination is FAILED with the plain reason, nothing written.
- Drive sign-in is `drive.file`: the platform only sees folders it created. A client folder made by hand gives the existing plain message (`DRIVE_NOT_VISIBLE_MESSAGE`) and the "Create platform folder" fix.
- Files are owned by the client's Drive owner via `getClientDrive` (agency's own Drive login → grey account → fail); no new resolver.
- Google Doc conversion happens at upload (Drive import to `application/vnd.google-apps.document`), within `drive.file`.

## White label

1. **Whose accounts?** The client's Drive owner from `getClientDrive` (agency's own Drive login → grey account → refuse). A BROKEN agency login fails, it doesn't drop to grey.
2. **Sender:** no email is sent.
3. **Reaches the client?** Yes, through their existing view-only Drive folder, so everything in it is in the agency's name only (see anti-goals). It obeys `OUTBOUND_MODE`.
4. **Tenancy:** team-side feature (Tools → Content, the scheduler); the post's client gives the folder; no portal code.
5. **Per-agency feature:** under the existing `tool:content` / blog automation keys; no new key.
6. **Data:** no magnet DB.
7. **Tests:** two agencies (own Drive login vs grey account), refusal when neither is connected, cross-client (post of client X never writes into client Y's folder), and an `OUTBOUND_MODE=off` refusal test.

## Approaches considered

- **A. Drive as a publish destination (chosen).** Automatic, has status and Retry, reuses the publish flow and auto-publish.
- B. A manual "Save to Drive" button. Least code, but nothing automatic and no status; doesn't scale to 75 clients.
- C. A background job watching for approved posts. More moving parts next to a publish step that already does this.

## Left to the builder

- How the Google Doc gets inline photos (convert the Word export with embedded images, or an HTML import with images uploaded first); the requirement is photos inline in the Doc.
- Which HTML render goes in the file (designed template vs plain semantic): pick the one a site builder pastes cleanly, and say which.
- Where the Drive delivery state lives on `BlogPost` (folder id, doc id, delivered at, last error) and the Blog settings field name; one migration.
