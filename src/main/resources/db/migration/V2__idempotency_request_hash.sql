-- Fingerprint of the request that claimed each idempotency key, so a key
-- reused for a different request can be refused. Null for rows written before
-- this column existed; those keys are not checked.
alter table idempotency_key add column request_hash varchar(64);
