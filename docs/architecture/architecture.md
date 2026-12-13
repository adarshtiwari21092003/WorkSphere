# WorkSphere Architecture

```mermaid
flowchart TD
    U[User Browser] --> W[Next.js Web Application]
    W -->|JWT + Organization Context| A[Express API]
    A --> AUTH[Authentication and RBAC]
    A --> P[Project Routes]
    A --> T[Task Routes]
    AUTH --> DB[(PostgreSQL)]
    P --> DB
    T --> DB
    T --> ACT[Activity and Audit Records]
    ACT --> DB
    A --> R[(Redis)]
```

## Request flow

1. The user signs in through the web application.
2. The API validates credentials and issues an access token.
3. Protected requests include the bearer token and organization ID.
4. Middleware verifies the user and organization membership.
5. Project and task operations are restricted to the selected organization.
6. Task updates use version-based conditional writes to detect stale changes.
7. Supported mutations write activity and audit records.

## Isolation

Organization-scoped routes validate membership before accessing organization resources. Resource queries additionally scope through the owning organization.

## Concurrency

A task update succeeds only when the submitted version matches the current database version. Successful updates increment the version. Stale writes return HTTP 409.

## Scope boundary

The diagram describes the implemented MVP flow. Redis is provisioned for infrastructure; a complete background workflow execution pipeline is not yet implemented.
