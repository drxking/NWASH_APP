Restore the simple phone + device identifier authentication contract used by the NWASH mobile app. The product decision is explicit: no OTP, email/password UI, SMS provider or deviceCredential requirement for this mobile flow. The recently implemented verified-enrollment-only routes return 403 for this client and must be changed to match the contract below. Do not enable a development bypass silently; implement this as the intended configured authentication policy.

All paths use /api/v1/auth.

POST /signup
{
  "fullName": "Sam Example",
  "phoneNumber": "+9779812345678",
  "address": "Kathmandu",
  "device": {
    "platform": "android",
    "identifierType": "android_id",
    "identifier": "1234567890abcdef"
  }
}

POST /login
{
  "phoneNumber": "+9779812345678",
  "device": {
    "platform": "ios",
    "identifierType": "idfv",
    "identifier": "12345678-1234-1234-1234-123456789abc"
  }
}

Both successful endpoints return an immediate session, not a verification challenge:
{
  "accessToken": "...",
  "tokenType": "Bearer",
  "expiresIn": 3600,
  "refreshToken": "...",
  "user": {
    "id": "stable-existing-user-uuid",
    "fullName": "Sam Example",
    "phoneNumber": "+9779812345678",
    "address": "Kathmandu"
  }
}

The mobile app reads the platform identifier automatically for every signup/login request and fails locally if it is unavailable. Android ID is scoped to signing key, device and OS user; iOS IDFV may change after all vendor apps are removed. These are spoofable recognition signals. Accepting them as the sole login factor is the product's chosen security tradeoff; do not describe it as verified phone ownership.

Implement signup by validating and normalizing the phone, trimmed full name (1–100 characters), trimmed address (1–500), and matching platform/identifier type. Create the user and initial device binding atomically. Use a unique normalized phone constraint and return 409 for duplicate signup. Do not mark a phone SMS-verified. Do not create another account or overwrite a binding when an existing phone signs up again.

Implement login by matching the normalized phone and the stored device binding. Issue a bearer session only for a matching active binding. Unknown/mismatched/revoked bindings return generic 401 or 403. Do not require OTP, an SMS sender or deviceCredential. Never silently attach a new device from login input. Changed/lost devices go through support; there is no automatic reassignment or account merge.

Retain versioned keyed HMAC storage for identifiers, TLS, sensible rate limiting, revocation and bearer-session validation for protected endpoints. Keep authentication request bodies, identifiers and tokens out of logs. Preserve existing user UUIDs, report ownership and attachment storage. Never merge by name/address or invent phone values for existing users. Any legacy account migration remains a separate explicit process.

Mobile behavior: see [phone-auth.md](phone-auth.md) for the implemented client. It stores access/refresh tokens securely, serializes refresh rotation and shows read-only profile details. The entry screen offers only Sign up and Sign in. There are no signout, forget-device, or guest-entry actions. Phone number is mandatory at signup; there is no separate phone-linking flow in the app. Return expiresIn and refreshToken along with the access token in all session responses. No OTP or deviceCredential is submitted.

Error contract: 400 invalid input, 401 authentication failure, 403 unrecognized/unauthorized device, 409 duplicate signup, 429 throttling, 503 service unavailable. Include automated tests for signup/login success without OTP, duplicate races, unknown devices, shared devices with separate phone accounts, unavailable/reset identifiers, revoked bindings, bearer authorization, and preservation of existing account IDs and issue data. Document any remaining deployment configuration and migration steps.

## Current requirement: separate local and server records

Implement or verify the following backend contract for the mobile app's two tabs. This requirement replaces any proposal to bulk-download or restore the whole issue history to the phone after signin. Inspect the backend first and reuse existing read/upload endpoints, storage, and ownership checks. Do not create a second records system.

- **On this phone:** issues created in this installation stay in private mobile storage and remain available offline. Existing uploads continue; acknowledged uploads keep their original local files.
- **Server records:** an online, read-only, paginated view of the authenticated user's uploaded issues. The app loads one page at a time and replaces it when navigating. Photos and recordings are requested only when selected. Server records are never inserted into the local issue store.
- Login returns the user's permanent original account ID and profile, plus tokens. Do not embed issue history or media bytes in auth responses.
- After uninstall/reinstall, the local tab is empty. Following successful signin, the user can browse previously uploaded issues in the server tab. Unsynced local drafts cannot be recovered. Existing rules for changed/revoked device identifiers still apply; do not silently rebind accounts by phone number alone.

### Read endpoints

All endpoints require bearer authorization and derive ownership exclusively from the authenticated user. Never trust a query/body ownerId or phone number to select an account. Disabled/deleted users and revoked sessions must not gain access. Return 404 for both missing and other users' issues/media.

`GET /api/v1/issues?limit=20&cursor=<opaque-cursor>`

Return HTTP 200:

```json
{
  "issues": [
    {
      "id": "server-issue-uuid",
      "clientIssueId": "original-mobile-issue-id",
      "clientCreatedAt": "2026-11-25T10:00:00.000Z",
      "clientUpdatedAt": "2026-11-25T10:05:00.000Z",
      "receivedAt": "2026-11-25T10:10:00.000Z",
      "description": "Water leaking beside the road",
      "locationStatus": "captured",
      "location": {
        "latitude": 27.7,
        "longitude": 85.3,
        "accuracy": 8,
        "timestamp": 1795600800000
      },
      "attachments": [
        {
          "id": "server-attachment-uuid",
          "clientAttachmentId": "original-mobile-photo-id",
          "kind": "photo",
          "mimeType": "image/jpeg",
          "sizeBytes": 123456,
          "sha256": "verified-file-sha256",
          "createdAt": "2026-11-25T10:01:00.000Z",
          "durationMs": null,
          "contentPath": "/api/v1/issues/server-issue-uuid/attachments/server-attachment-uuid/content"
        }
      ]
    }
  ],
  "nextCursor": "opaque-next-cursor-or-null"
}
```

The final page uses JSON `null`, not the string `"null"`. Empty accounts return `{"issues":[],"nextCursor":null}`. Default limit 20, maximum 100; never return more rows than requested. Use indexed keyset pagination ordered by `clientCreatedAt DESC, id DESC`, with both values in the cursor and the same comparison/order on subsequent pages. Validate and bound cursors; changing records or inserting newer records must not shift existing rows between page boundaries. Include only committed issues and attachment metadata, never inline/base64 media. Preserve original client timestamps and identifiers. Do not automatically mark records read or modify them on GET.

`locationStatus` is one of `none`, `pending`, `captured`, `unavailable`. Captured locations include finite latitude, longitude, nonnegative accuracy and a numeric epoch-millisecond timestamp. Other statuses may omit location. Attachment kind is `photo` or `audio`; audio may include a finite nonnegative `durationMs`. Keep existing upload limits (20 photos, 10 recordings, description up to 10,000 characters). IDs must be 1–128 ASCII letters, digits, underscores, or hyphens. Preserve existing safe IDs; do not invent replacement client IDs. Optional existing workflow fields may remain additive.

`GET /api/v1/issues/:id`

Return HTTP 200 with `{"issue": <same complete issue shape>}`. The app requests detail when the user chooses View record. This endpoint remains read-only; there is no server-edit or delete UI in this change.

`GET /api/v1/issues/:issueId/attachments/:attachmentId/content`

Verify both the issue owner and attachment-to-issue relationship. Stream original bytes with correct Content-Type/Content-Length. Support audio Range requests (206 with Content-Range and Accept-Ranges; 416 for unsatisfiable ranges). The app constructs this same-origin path and sends bearer headers directly to native image/audio readers. Do not require cookies, public links, redirects to another host, or tokens in query strings. Return ordinary auth statuses on failure. Send private, no-store cache policy on protected JSON and media so clients/proxies do not intentionally persist server history. Native decoders may still buffer media temporarily; no durable mobile backup is intended.

### Durability, compatibility and errors

Store issue rows and original attachments durably by stable user ID, independent of login sessions, device installations, or container lifetimes. Do not delete server history on reinstall, token rotation, or device-binding recovery. Preserve existing files and ownership through migrations. Keep POST /issues and its existing multipart metadata/media contract compatible. Keep unique `(ownerId, clientIssueId)` constraints: identical snapshot retry returns the original issue, changed contents return 409. A successful upload must already be retrievable through read endpoints.

Use 400 for invalid pagination/input, 401 for missing/expired/invalid bearer credentials, 403 for forbidden device/account policy, 404 for inaccessible or missing records, 429 with Retry-After, and 503 for temporary dependency failure. Do not return HTML or a successful empty list to hide a server failure. Continue supporting the existing refresh-token contract. Keep tokens, device identifiers and auth bodies out of logs.

### Validation and handoff

Implement automated tests for owner isolation on list/detail/media, empty accounts, bounded pagination with equal timestamps and new inserts, malformed cursors, detail/media correctness, Range handling, expired tokens, throttling, and restart durability. Test signup → upload → discard client state → login with the same active device binding → browse the same account and uploaded records, preserving account and issue IDs. Test that a reset/unknown device identifier does not silently replace a binding or gain access. Preserve existing accounts/data without seeding fake history.

Deliver implementation, migrations if needed, tests and exact curl/JSON examples for login, first/next issues page, detail and authenticated image/audio requests. Document database and attachment-storage backup/restore procedures. Report any remaining deployment work and device recovery limitations. Do not implement a bulk-restore API, require full-history syncing on signin, or add OTP/password/signout/forget-device UI for this task.
