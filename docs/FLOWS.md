# Flows

## Post an entry

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant W as JournalEntryController
    participant S as LedgerService
    participant P as JournalEntryPoster
    participant D as JournalEntry.create
    participant DB as Postgres

    C->>W: POST /journal-entries (+ Idempotency-Key)
    W->>W: validate body (400 if invalid)
    W->>S: post(command, key)
    alt key already stored
        S->>DB: select idempotency_key
        alt same request fingerprint
            S-->>W: original entry
        else different request
            S-->>W: IdempotencyKeyReusedException (409)
        end
    else new key or no key
        S->>P: post(command, key)
        Note over P,DB: one transaction
        P->>DB: SELECT ... FOR UPDATE on each account, ascending id
        P->>D: create(description, lines)
        D-->>P: entry, or InvalidAmount / InvalidJournalEntry (422)
        P->>DB: insert entry and lines, bump posting_count and version
        P->>DB: insert idempotency_key (key, entry id, fingerprint)
        P-->>S: entry
        S-->>W: entry
    end
    W-->>C: 201 Created + Location
```

## Two requests race with the same key

```mermaid
sequenceDiagram
    participant A as Request A
    participant B as Request B
    participant DB as Postgres

    A->>DB: lock account 1, account 2
    B->>DB: lock account 1 (waits for A)
    A->>DB: insert lines, insert key "k"
    A->>DB: commit
    DB-->>B: lock granted
    B->>DB: insert lines, insert key "k"
    DB-->>B: duplicate key, roll back everything
    B->>DB: read key "k" (fingerprint matches)
    B-->>B: return A's entry
```

## What the factory checks

```mermaid
flowchart TD
    start([create description, lines]) --> two{2 or more lines?}
    two -- no --> e1[422 entry_not_balanced]
    two -- yes --> fit{every amount fits numeric 19,4?}
    fit -- no --> e2[422 invalid_amount]
    fit -- yes --> cur{one currency, matching every account?}
    cur -- no --> e1
    cur -- yes --> zero{signed sum is 0?}
    zero -- no --> e1
    zero -- yes --> ok([entry with lines at scale 4])
```

## Read a balance and the ledger

```mermaid
sequenceDiagram
    participant C as Client
    participant S as LedgerService
    participant DB as Postgres
    C->>S: GET /accounts/{id}/balance
    S->>DB: exists(account)? else 404
    S->>DB: select coalesce(sum(amount), 0) from journal_line where account_id = ?
    S-->>C: {accountId, currency, balance}
    C->>S: GET /accounts/{id}/ledger
    S->>DB: lines join entry, order by line id
    S->>S: running balance = previous + amount
    S-->>C: {accountId, lines[]}
```

## Measured: trial balance after the e2e run

The e2e run posts one cash sale, one card sale with a fee, 40 concurrent posts
and 10 concurrent retries with one key. The chart is drawn from the balances
`GET /accounts/{id}/balance` returned in that run; the sum is zero.

![Trial balance after the e2e run](screenshots/trial-balance.png)
