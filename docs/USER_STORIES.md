# User stories

Each story lists what must be true and the tests that check it. "e2e" means
`tools/screenshots/run.mjs`, which the `e2e` workflow runs against the app
started with docker compose.

## US-1 Open an account
As a bookkeeper, I create an account with a name, a currency and a type, so I
can post to it.

- `POST /accounts` with `name`, a 3-letter upper-case `currency` and one of
  `ASSET`, `LIABILITY`, `EQUITY`, `REVENUE`, `EXPENSE` answers 201 with a
  `Location` header.
- A missing field or a bad currency answers 400 `invalid_request`.

Tests: `LedgerApiTest`, e2e ("POST /accounts ... answers 201").

## US-2 Post a balanced entry
As a bookkeeper, I post an entry of two or more lines whose amounts sum to
zero, so every movement of money has both sides recorded.

- A balanced entry answers 201 with its lines.
- Lines that do not sum to zero answer 422 `entry_not_balanced`, and nothing is
  written.
- Lines in different currencies, or in a currency other than the account's,
  answer 422.
- Fewer than two lines answers 400.
- An unknown account answers 404.

Tests: `JournalEntryBalanceTest` (6), `LedgerApiTest`, e2e.

## US-3 Amounts are stored exactly as checked
As an auditor, I need the stored lines to sum to zero, not only the request.

- An amount with more than 4 decimal places (e.g. `0.00005`) answers 422
  `invalid_amount`.
- An amount with more than 15 digits before the point answers 422
  `invalid_amount` (it used to answer 500).
- `12.500000` is accepted: trailing zeros are not extra precision.

Tests: `JournalEntryAmountTest` (5), `LedgerApiTest.rejectsAnAmountWithMoreThanFourDecimalPlacesWith422`, e2e.

## US-4 Retry safely
As a client on a bad network, I resend a post with the same `Idempotency-Key`
and get the first result, so a retry never posts twice.

- The same key and the same request return the same entry id, and the balance
  moves once.
- Ten concurrent requests with one key create exactly one entry.
- `100` and `100.00` count as the same request.

Tests: `LedgerServiceIdempotencyTest`, `LedgerApiTest`, `ConcurrentPostingIT`, `PostEntryCommandTest`, e2e.

## US-5 A reused key is refused
As a client developer, I want a bug where two different posts share a key to
fail loudly, not to silently return the wrong entry.

- The same key with a different request answers 409 `idempotency_key_reused`,
  and nothing is posted.

Tests: `LedgerServiceIdempotencyTest.aKnownKeySentWithADifferentRequestIsRefused`,
`LedgerApiTest.reusingAnIdempotencyKeyForADifferentEntryIsRefusedWith409`, e2e.

## US-6 Concurrent posts do not lose updates
As the owner of a busy account, I need every concurrent post applied exactly
once.

- 40 concurrent posts of 1.25 move the balance by exactly 50.00.
- Posts touching the same accounts in different orders do not deadlock.

Tests: `ConcurrentPostingIT`, e2e.

## US-7 Read balances and history
As a bookkeeper, I read an account's balance and its lines with a running
balance.

- `GET /accounts/{id}/balance` is the signed sum of the account's lines.
- `GET /accounts/{id}/ledger` lists lines oldest first; the last running
  balance equals the balance.
- Across all accounts in one currency, the balances sum to zero.
- An unknown account answers 404.

Tests: `LedgerApiTest`, e2e (trial balance).
