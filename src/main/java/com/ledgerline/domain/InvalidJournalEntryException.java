package com.ledgerline.domain;

/**
 * Raised by the {@link JournalEntry} factory when a proposed entry breaks a
 * bookkeeping invariant: fewer than two lines, mixed currencies, or a signed
 * line total that is not exactly zero. Surfaces to callers as HTTP 422.
 * {@link InvalidAmountException} is the case of an amount the ledger cannot
 * store exactly.
 */
public class InvalidJournalEntryException extends RuntimeException {

    public InvalidJournalEntryException(String message) {
        super(message);
    }
}
