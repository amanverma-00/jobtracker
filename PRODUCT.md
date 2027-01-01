# Trackit

<!-- impeccable:product-schema 1 -->

## Platform
web

## Stack
User confirmed React, TypeScript, and Vite for the frontend. Existing Express and PostgreSQL backend, with a Manifest V3 LinkedIn extension.

## Users
Job seekers who want to capture a listing while browsing LinkedIn and organize their applications in one place.

## Product Purpose
Replace repeated manual entry with user-triggered capture, then make saved details and application progress easy to find.

## Operating Context
The extension captures the selected job. The web dashboard reads the same account's saved records. Sign-in is separate on each surface. Users work through applications on desktop and check progress on mobile.

## Capabilities and Constraints
Email/password accounts, revocable sessions, job snapshots, salary as listed, duplicate protection, and status history already exist. This frontend adds search, filtering, pagination, status changes and notes. RabbitMQ delivery and password recovery remain outside this build. Never invent saved applications or display synthetic activity as the user's data.

## Brand Commitments
Trackit name. User requests an aesthetic, minimal interface. Keep wording direct and useful.

## Evidence on Hand
Backend and extension under server/ and extension/. No supplied company logos or marketing proof. Test fixtures must remain isolated from real accounts.

## Product Principles
- A listing's captured details belong to the person who saved it.
- Missing information is visible rather than guessed.
- Status changes are explicit and recorded.
- The interface should make the next action clear.
