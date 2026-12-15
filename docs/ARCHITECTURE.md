# Architecture

ledgerline is one Spring Boot service over one Postgres database. The code is
split into four layers, and each layer only calls the one below it.

## Components

```mermaid
flowchart LR
    client([HTTP client])
    subgraph web["web: HTTP only"]
        AC[AccountController]
        JC[JournalEntryController]
        EH[ApiExceptionHandler]
    end
    subgraph service["service: use cases and transactions"]
        LS[LedgerService]
        JP[JournalEntryPoster]
    end
    subgraph domain["domain: rules, no Spring"]
        JE[JournalEntry.create]
        M[Money]
        A[Account]
    end
    subgraph repo["repo: Spring Data JPA"]
        AR[AccountRepository]
        JR[JournalEntryRepository]
        LR[JournalLineRepository]
        IR[IdempotencyRecordRepository]
    end
    db[(Postgres 16, Flyway)]

    client --> AC & JC
    AC & JC --> LS
    LS --> JP
    LS & JP --> JE
    LS & JP --> AR & JR & LR & IR
    AR & JR & LR & IR --> db
    EH -. maps exceptions .-> client
```

| Package | Holds | Depends on |
| --- | --- | --- |
| `web` | Controllers, request/response records (`AccountDtos`, `JournalDtos`), `ApiExceptionHandler` | `service`, `domain` (types only) |
| `service` | `LedgerService` (accounts, reads, idempotency), `JournalEntryPoster` (the one write transaction), `PostEntryCommand`, `LedgerRow`, service exceptions | `domain`, `repo` |
| `domain` | Entities and value objects: `Account`, `JournalEntry`, `JournalLine`, `Money`, `PostingLine`, `IdempotencyRecord`, domain exceptions | JPA annotations only |
| `repo` | Spring Data interfaces, including the locking query and the key insert | `domain` |

The web layer never touches a repository, and the domain never calls Spring.
Requests are turned into a `PostEntryCommand` at the edge, so the service does
not know about HTTP.

## Data model

```mermaid
erDiagram
    ACCOUNT ||--o{ JOURNAL_LINE : "posted to"
    JOURNAL_ENTRY ||--|{ JOURNAL_LINE : "made of (2 or more)"
    JOURNAL_ENTRY ||--o| IDEMPOTENCY_KEY : "created by"

    ACCOUNT {
        bigint id PK
        varchar name
        varchar currency "ISO 4217, 3 letters"
        varchar account_type "ASSET, LIABILITY, EQUITY, REVENUE, EXPENSE"
        bigint posting_count "bumped on every post"
        bigint version "optimistic lock backstop"
    }
    JOURNAL_ENTRY {
        bigint id PK
        varchar description
        varchar currency
        timestamptz posted_at
    }
    JOURNAL_LINE {
        bigint id PK
        bigint entry_id FK
        bigint account_id FK
        numeric amount "19,4; positive debit, negative credit"
    }
    IDEMPOTENCY_KEY {
        varchar idem_key PK
        bigint journal_entry_id FK
        timestamptz created_at
        varchar request_hash "SHA-256 of the request, V2"
    }
```

There is no balance column. A balance is `sum(amount)` over the account's
lines, so it cannot drift from the ledger.

## Rules the domain enforces

`JournalEntry.create` is the only way to build an entry. It checks, in order:

1. At least two lines.
2. Every amount fits `numeric(19, 4)` exactly: at most 4 decimal places and 15
   digits before the point. Without this, `0.00005 + 0.00005 - 0.0001` balances
   in Java but is stored as `0.0001 + 0.0001 - 0.0001`, which does not.
3. All lines share one currency, and it matches each line's account.
4. The signed sum is exactly zero.

Lines are stored at scale 4, so the response to a post shows the same numbers
the database holds.

## Patterns used, and why

| Pattern | Where | Why |
| --- | --- | --- |
| Layered architecture | `web` / `service` / `domain` / `repo` | Each layer has one job and can be tested alone (`JournalEntryBalanceTest` needs no Spring). |
| Factory method | `JournalEntry.create` | An unbalanced entry cannot exist in memory, not just in the database. |
| Value object | `Money`, `PostingLine`, `PostEntryCommand` (records) | Immutable, compared by value, no identity. |
| Repository | `repo` interfaces | Persistence behind interfaces; the service never writes SQL except the two documented queries. |
| Command | `PostEntryCommand` | The use case input is independent of the HTTP request shape. |
| Pessimistic locking, ordered | `AccountRepository.findByIdForUpdate`, ascending id | Concurrent posts on the same account run one after another; a fixed order prevents deadlocks. |
| Optimistic lock backstop | `@Version` on `Account` | Catches any future code path that changes an account without the lock. |
| Idempotency key with request fingerprint | `IdempotencyRecord`, `PostEntryCommand.fingerprint()` | A retry returns the first result; a different request with the same key is refused (409). |
| Error envelope | `ApiExceptionHandler` | One response shape for every error: `{"error": {code, message, details}}`. |

## Errors

| Status | `code` | When |
| --- | --- | --- |
| 400 | `invalid_request` | Body fails validation (missing field, bad currency format, fewer than two lines) |
| 404 | `not_found` | Unknown account or entry |
| 409 | `idempotency_key_reused` | The key already belongs to a different request |
| 422 | `entry_not_balanced` | Lines do not sum to zero, or currencies are mixed or do not match an account |
| 422 | `invalid_amount` | An amount has more than 4 decimal places or more than 15 digits before the point |

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `JDBC_URL` | `jdbc:postgresql://localhost:5432/ledgerline` | Database URL |
| `DB_USER` | value of `POSTGRES_USER` | Database login; no built-in default (compose sets `ledgerline`) |
| `DB_PASSWORD` | value of `POSTGRES_PASSWORD` | Database password; no built-in default (compose reads it from `.env`) |
| `SERVER_PORT` | `8080` | HTTP port |

Flyway applies `src/main/resources/db/migration` on start, and Hibernate runs
with `ddl-auto: validate`, so the mapping and the schema must agree.

## Known limits

- No authentication or tenants: anyone who can reach the API can post.
- `GET /accounts/{id}/ledger` returns every line, with no paging.
- Keys stored before migration V2 have no fingerprint, so a different request
  reusing one of them still replays the old entry instead of getting 409.
- Idempotency keys are kept forever; there is no expiry job.
