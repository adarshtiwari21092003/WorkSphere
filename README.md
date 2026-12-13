# WorkSphere

Multi-tenant project management and workflow platform.

## Overview

WorkSphere provides an organization-scoped workspace for managing projects and tasks. It includes authentication, organization membership, role-based access, task versioning, activity tracking and a responsive dashboard.

## Technology Stack

- Frontend: Next.js, React, TypeScript, Tailwind CSS
- Backend: Node.js, Express 5, TypeScript
- Database: PostgreSQL, Prisma ORM
- Cache / infrastructure: Redis, Docker Compose
- Authentication: JWT access tokens, hashed refresh tokens, bcrypt
- Validation: Zod
- Testing: Jest, Supertest (test files still need to be added/configured)

## Implemented Features

- User registration and login
- Organization creation and membership
- Organization-scoped project listing, creation and updates
- Task creation, listing and updates
- Role-based authorization
- Tenant isolation checks
- Optimistic concurrency using task version numbers
- HTTP 409 response for stale task updates
- Activity and audit log records for supported mutations
- Assignment notifications
- Responsive dashboard and Kanban-style task board
- Health and readiness endpoints
- Docker Compose infrastructure for PostgreSQL and Redis

## Local Setup

Requirements: Node.js, npm and Docker Desktop.

1. Clone the repository.
2. Install dependencies:

   ```bash
   npm install
   ```

3. Configure the root `.env` file using `.env.example`.
4. Start infrastructure:

   ```bash
   docker compose up -d
   ```

5. Generate Prisma client and apply migrations:

   ```bash
   npm run db:generate --workspace=@worksphere/api
   npm run db:migrate --workspace=@worksphere/api
   ```

6. Start the API in one terminal:

   ```bash
   npm run dev --workspace=@worksphere/api
   ```

7. Start the web app in another terminal:

   ```bash
   npm run dev --workspace=@worksphere/web -- --port 3001
   ```

8. Open http://localhost:3001.

Check the actual package scripts and `.env.example` if your local configuration uses different command names or ports.

## API

Base URL: `http://localhost:4100/api/v1`

Main route groups:

- `/auth`
- `/organizations`
- `/projects`
- `/tasks`

Health endpoints:

- `/health`
- `/ready`

Protected organization routes require a valid access token and the `x-organization-id` header.

## Concurrency and Tenant Isolation

Project and task queries are scoped to the authenticated user's organization.

Task updates require the current `version`. The update uses a conditional database write and increments the version. If another update has already changed the task, the API returns `409 VERSION_CONFLICT` rather than silently overwriting the newer data.

## Security Notes

- Passwords are hashed using bcrypt.
- Refresh tokens are stored as hashes.
- Access tokens are checked against active user records.
- Organization membership and role checks protect organization resources.
- HTTP security headers, CORS and API rate limiting are configured.
- Production deployment requires strong secrets and HTTPS.

## Known Limitations

This repository currently represents a working MVP, not the complete production scope.

- Automated Jest test files are not currently detected by the test runner.
- Frontend refresh-token renewal is not fully wired into the request helper.
- Workflow rules are modeled, but a complete workflow execution worker is not implemented.
- Dedicated team/invitation management, attachment upload and full comments/milestones APIs remain incomplete.
- Notification delivery and deduplication are not a complete production pipeline.
- Dedicated analytics and AI agent services are not complete.
- Some dashboard navigation sections are placeholders.
- Production deployment, monitoring and backup evidence must be added separately.

## Verification

The following local checks completed successfully during development:

- API TypeScript typecheck
- API TypeScript production build
- Next.js production build

The Jest command currently reports that no test files were found. Do not interpret this as a passing test suite.

## License

Add the license applicable to your distribution before publishing.
