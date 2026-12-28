> **Historical document.** It describes the Express/Drizzle/Docker architecture that was removed on 2026-12-05. The app is now a static React frontend talking to Supabase directly: see the [README](../README.md).

# Technology Decisions

## Overview

This document outlines the major technology choices for the libray-app project and the rationale behind them.

---

## Frontend

**Framework**: React with TypeScript
- Modern, widely-adopted component-based framework
- Excellent TypeScript support
- Large ecosystem for UI components and libraries
- Good mobile web support with progressive web app capabilities

**Build Tool**: Vite
- Fast, modern build tool with excellent developer experience
- TypeScript support out-of-the-box
- Hot module replacement for rapid development
- Smaller bundle sizes compared to Create React App

**UI Library**: shadcn/ui (built on Radix UI)
- Open-source component library
- Accessible components
- Highly customizable
- No dependency lock-in

**State Management**: TanStack Query (React Query)
- Open-source server state management
- Built-in caching and synchronization
- Great for API-driven applications
- Reduces frontend complexity

**Local Storage**: IndexedDB via dexie.js
- Open-source wrapper around IndexedDB
- Supports offline-first scenarios
- Simple API for complex queries
- Good TypeScript support

**Barcode Scanning**: `barcode-detector` (MIT) + `zxing-wasm` (MIT, zxing-cpp compiled to WASM)
- Uses the browser's native `BarcodeDetector` when it supports EAN-13 (Chrome/Android, Safari), otherwise the WASM ponyfill
- Much better than the legacy `@zxing/library` on rotated / small / low-contrast barcodes
- WASM is bundled with the app (no CDN dependency)
- Only checksum-valid ISBNs (978/979) are accepted; other barcodes are ignored
- Fallbacks: photo upload and manual ISBN entry

**Shelf photo scanning** (`frontend/src/services/shelfDeviceReader.ts`, `spineModels/`)
- `onnxruntime-web` (MIT, processor only) runs three networks in Web Workers: our own spine detector (`ml/train_detector.py`) and PP-OCRv5 mobile (Apache-2.0) to find and read the text. About 13 MB, downloaded on first use and kept in the browser cache
- The detector was trained for this app because the good public one (StairsCutter) is AGPL-3.0
- No WebGPU: every spine has another size, which it handles badly, and its engine is twice as big
- Fallback when the networks cannot run or find nothing: `shelfReader.ts` (edges between books, then Tesseract.js in both directions)
- The photo never leaves the device: only the text read on each spine is sent to the catalogues. Durations and counts of each scan (never the text or the picture) are recorded in `scan_timings`
- Several photos can be queued (`hooks/useShelfQueue.ts`): they are read one at a time, while the catalogue searches of the earlier ones go on
- Text across a spine is looked for at full resolution: smaller sizes (128, 96, 80 instead of 160) were faster but got more volumes wrong or lost titles on the test shelves
- The BnF answers are kept in the shared database and fetched there with `pg_net` (asynchronous, so no connection is held), not with the synchronous `http` extension; members can ask for an answer but never write one (`docs/platform.md`, "Catalogue cache")
- The text is matched on the BnF first, then Open Library
- A text typed by the user (`catalogueSearch.ts`) asks the BnF, Open Library and swisscovery at once; IdRef corrects the author's name
- French Wikipedia (its "did you mean" and its tolerant list of articles, no key) gives the right spelling of a title typed with a mistake; asked only when no book has every word typed, and no book is read from it
- Inventaire is asked last, only when the others have nothing good: it blocks a client for 30 minutes after about 20 searches, and the app then leaves it alone
- Every source has a switch, and administrators add others as data, without code (`services/sources/`, `docs/plans/sources-module.md`). A request with a key is sent by the database, so the key never reaches a browser
- Not used: the search of leslibraires.fr (forbidden by its robots.txt), Bedetheque and epagine (closed to programs), Google Books without a key (shared quota used up; an administrator can add it with a key)
- The best book is selected by the app when it clearly beats the next different book, and marked "Auto-selected"; it can be saved without a tap. Otherwise the user picks (`shelfRank.ts`)
- The editions of a book are one suggestion. The edition is chosen by the publisher on the spine, then by the one the shelf uses for the series: the ISBN can be another edition when the spine shows no publisher
- A missing volume number is only guessed between two known neighbours (2, ?, 4), never at the end of a run (`shelfContext.ts`)
- Sudoc is not searched by title: its search service does not accept calls from a browser
- `ml/replay_match.ts` measures the matching on saved readings: run it before and after a change
- A spine that cannot be read keeps its photo, so the user can type the title

**Book metadata lookup** (`frontend/src/services/bookLookup.ts`, all CORS-enabled, queried in parallel and merged)
- Open Library
- BnF SRU catalogue: authoritative for French BD / manga that Open Library often lacks

---

## Backend

**Framework**: Express.js with TypeScript
- Lightweight, flexible Node.js framework
- Excellent TypeScript support
- Mature ecosystem
- Simple to understand and maintain

**Runtime**: Node.js (LTS)
- Widely adopted for backend services
- Good performance
- Excellent tooling ecosystem

**Validation**: Zod
- Open-source TypeScript-first schema validation
- Type inference from schemas
- Used for API boundary validation

---

## Database

**Primary DB**: PostgreSQL
- Open-source, mature, reliable
- Excellent for complex queries
- Good TypeScript ORM support
- Self-hostable
- Great for production workloads

**ORM**: Drizzle ORM
- Lightweight TypeScript ORM
- Type-safe queries
- Zero-runtime overhead approach
- Good migration support
- Repository pattern friendly

**Alternative for Self-Hosting**: SQLite via Turso
- Open-source SQLite with Turso SDK
- Lightweight for small deployments
- Edge-friendly
- Repository pattern allows easy switching

**Migrations**: Drizzle Kit
- Type-safe migrations
- Version controlled schema changes
- Works with both PostgreSQL and SQLite

---

## External Integrations

**Book Metadata**: Open Library API
- Open-source, free public API
- Good coverage of ISBN/book data
- No authentication required
- No rate-limiting concerns for moderate use
- BnF SRU catalogue as a second source

**Authentication**: JWT (if needed)
- Open standard
- No third-party service dependency
- Simple to implement
- Works well with stateless backends

---

## Testing

**Unit/Integration Tests**: Vitest
- Fast, TypeScript-native test runner
- Drop-in replacement for Jest
- Great developer experience
- Open-source

**API Testing**: Supertest
- Open-source library for testing HTTP assertions
- Works well with Express
- Simple, readable API

---

## DevOps & Deployment

**Containerization**: Docker
- Open-source container platform
- Industry standard
- Reproducible deployments
- Works everywhere

**Composition**: Docker Compose
- Orchestrate frontend, backend, database locally
- Simple deployment definition
- Good for development and small production setups

**CI/CD**: GitHub Actions
- Free tier
- Native GitHub integration
- YAML-based workflow definition

---

## Shared Infrastructure

**Package Management**: npm Workspaces
- Built-in to npm
- No additional tooling required
- Lightweight monorepo setup
- Easy for developers to understand

**Shared Types**: TypeScript interfaces in shared/ package
- Single source of truth for API contracts
- Reduces duplication
- Type-safe frontend-backend communication

---

## Open-Source Justifications

- **All major dependencies are open-source or have viable open-source alternatives**
- No proprietary SaaS lock-in
- The entire stack can be self-hosted
- Good community support and long-term viability
- Lightweight, no unnecessary bloat
