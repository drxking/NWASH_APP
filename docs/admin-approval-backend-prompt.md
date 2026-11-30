# Backend agent prompt: admin approval before record uploads

You are implementing the backend for the existing NWASH React Native app. Inspect the existing backend first and extend its current phone-number + device-binding authentication and issue-upload architecture. Do not replace authentication, break existing accounts, or modify the mobile frontend.

## Product rule

Every newly registered user starts with `approvalStatus: "pending"`. A user may sign in and continue creating/saving issues locally while pending, but must not upload records until an administrator changes the account to `"approved"`. A `"rejected"` account also cannot upload. The server is authoritative: client-side button disabling is only a UX optimization and must not be trusted.

Existing accounts must be migrated to `approved` unless there is an explicit existing disabled/suspended state that must remain enforced separately. Preserve stable user IDs, device bindings, issue ownership, refresh tokens, and uploaded records.

## User/session contract

Add a durable, non-null user field:

```text
approvalStatus: pending | approved | rejected
approvalUpdatedAt: timestamp nullable
approvalUpdatedBy: admin user id nullable
approvalReason: text nullable
```

Return `approvalStatus` in the `user` object from `POST /api/v1/auth/signup`, `POST /api/v1/auth/login`, refresh-token responses, and the existing authenticated profile endpoint if one exists. Signup must return a normal session with `approvalStatus: "pending"`; do not pretend signup failed and do not issue a special anonymous token. Never include approval status from client input.

The existing phone + device-binding rules remain unchanged: normalize and validate the phone, create the first device binding atomically, do not silently rebind unknown devices, and keep tokens/device identifiers out of logs.

## Upload authorization

For `POST /api/v1/issues`, authenticate the bearer token, load the current user from durable storage, and require `approvalStatus = "approved"` immediately before accepting or committing the upload. Derive ownership only from the authenticated user. If the status is `pending` or `rejected`, return:

```http
HTTP/1.1 403 Forbidden
Content-Type: application/json
Cache-Control: no-store
```

```json
{
  "code": "ACCOUNT_NOT_APPROVED",
  "message": "This account is not approved to upload records.",
  "approvalStatus": "pending"
}
```

Use the actual current status in the response. Perform this check before writing files, creating issue rows, consuming idempotency state, or triggering downstream processing. Existing uploaded records remain readable to their owner according to the current server-records authorization policy; approval is an upload permission, not a history deletion or account deletion.

The check must also apply to retries and every alternate issue-ingestion route. A race where an admin rejects a user during an upload must not allow a new unapproved upload to commit: re-check status in the same transaction/commit boundary used to finalize the issue. Preserve existing idempotency behavior for approved uploads.

## Admin API and authorization

Use the backend's existing admin authentication and role model. Never treat a mobile phone/device-bound user as an administrator solely because they know a user ID. Add or extend these protected admin-only endpoints (adapt naming to the existing API conventions if necessary):

- `GET /api/v1/admin/users?approvalStatus=pending&limit=20&cursor=...` — list users with approval status, profile fields needed for review, and signup/approval timestamps; do not return tokens, device identifiers, or secrets.
- `PATCH /api/v1/admin/users/:userId/approval` — body `{ "approvalStatus": "approved" | "rejected", "reason"?: "..." }`.

Require an authenticated administrator role, validate the target ID and reason length, use an atomic update, record `approvalUpdatedAt` and `approvalUpdatedBy`, and write an audit event containing actor, target, old status, new status, reason, timestamp, and request ID. Do not allow an admin to change their own role through this endpoint. Return 404 without leaking whether a non-visible user exists, and return 403 for authenticated non-admins. Use 400 for invalid status/body, 401 for missing/invalid credentials, and 429 with `Retry-After` for throttling.

If the project already has an admin dashboard/API, integrate the approval action there rather than creating a second user-management system. The mobile app does not need an admin UI for this task.

## Tests and delivery

Implement a migration, server code, automated tests, and concise API documentation. At minimum test:

1. Signup creates `pending` and returns it in the session user.
2. Login and refresh return the latest status after an admin approval/rejection.
3. Pending and rejected users receive 403 `ACCOUNT_NOT_APPROVED` and no issue/file/idempotency row is created.
4. Approved users can upload normally; identical approved retries preserve existing idempotency behavior.
5. A status change to rejected/approved takes effect without recreating the account or changing issue ownership.
6. Non-admins cannot list or change approvals; admin changes are audited.
7. Existing accounts/data migrate safely to `approved` and existing auth/device/record tests remain green.
8. Approval checks cover all issue upload routes and are race-safe at commit time.

Provide exact curl examples for pending signup, admin pending-user listing, admin approval, rejected upload, and successful approved upload. Document migration/rollback, audit retention, and deployment configuration. Do not add OTP, email/password UI, auto-approval, client-controlled approval fields, bulk record restore, or deletion of local/server records.
