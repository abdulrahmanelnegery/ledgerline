package com.ledgerline.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;

/**
 * Maps a client-supplied {@code Idempotency-Key} to the entry it created. The
 * key is the primary key, so a concurrent second insert with the same value
 * fails at the database and the caller re-reads the original result.
 *
 * <p>{@code requestHash} is the fingerprint of the request that created the
 * entry, so a key reused for a different request can be refused. It is null
 * for rows written before the column existed; those are not checked.
 */
@Entity
@Table(name = "idempotency_key")
public class IdempotencyRecord {

    @Id
    @Column(name = "idem_key", length = 255)
    private String key;

    @Column(name = "journal_entry_id", nullable = false)
    private Long journalEntryId;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "request_hash", length = 64)
    private String requestHash;

    protected IdempotencyRecord() {
        // for JPA
    }

    public IdempotencyRecord(String key, Long journalEntryId, Instant createdAt, String requestHash) {
        this.key = key;
        this.journalEntryId = journalEntryId;
        this.createdAt = createdAt;
        this.requestHash = requestHash;
    }

    /** True when this key was stored for the same request, or before hashes were kept. */
    public boolean matches(String fingerprint) {
        return requestHash == null || requestHash.equals(fingerprint);
    }

    public String getKey() {
        return key;
    }

    public Long getJournalEntryId() {
        return journalEntryId;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public String getRequestHash() {
        return requestHash;
    }
}
