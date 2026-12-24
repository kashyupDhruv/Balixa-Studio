# Security Specification — Bright Future Computer Training Centre (Cloud Firestore)

## 1. Data Invariants
1. Default-deny catch-all at root (`match /{document=**} { allow read, write: if false; }`).
2. Administrator privilege is strictly verified by `request.auth != null && request.auth.token.email_verified == true` combined with either the bootstrapped verified admin email (`devilkashyup@gmail.com`) or an active document in `/admins/{request.auth.uid}`.
3. Student PII (`/students/*`, `/fees/*`, `/payments/*`, `/feeAdjustments/*`, `/feeInstallments/*`) is strictly restricted to admins or the matching authenticated owner (`ownerUid == request.auth.uid` or verified matching `email` on initial login linkage).
4. Unauthenticated public visitors can ONLY read explicitly published non-PII records (`courses`, `additionalCourses`, `roadmaps`, `modules`, `branches`, `gallery`, `announcements`, `projects` where `status == 'approved' && is_public == 1`, `adminSettings/site_config`, and exact-token verification records in `idCards`/`certificates`).
5. Public write access is ONLY allowed for validated `create` operations on `admissionEnquiries`, `franchiseInquiries`, and `contactInquiries` (never read/update/delete).
6. Duplicate Student IDs are prevented atomically via `/studentCodes/{normalizedCode}` inside a Firestore transaction.
7. Historical payment and audit records are protected from accidental non-admin deletion.

## 2. Adversarial Payloads ("Dirty Dozen")
1. Unauthenticated write to `/courses/1` -> DENIED.
2. Unauthenticated list of `/students` -> DENIED.
3. Unverified email spoofing admin email `devilkashyup@gmail.com` (`email_verified: false`) -> DENIED.
4. Student reading another student's `/fees/{otherId}` -> DENIED.
5. Student updating their own `/students/{id}` `status` or `valid_until` -> DENIED.
6. Student creating `/admins/{uid}` self-promotion doc -> DENIED.
7. Student writing `/payments/{id}` with `status: 'approved'` directly -> DENIED.
8. Public visitor creating `/admissionEnquiries/{id}` with oversized 20 KB message -> DENIED.
9. Invalid document ID containing special characters or > 128 chars -> DENIED.
10. Student reading unpublished `/courses/{id}` (`status: 'draft'`) -> DENIED.
11. Student deleting `/auditLogs/{id}` or `/payments/{id}` -> DENIED.
12. Student submitting `/examAttempts/{id}` with forged `ownerUid` -> DENIED.
