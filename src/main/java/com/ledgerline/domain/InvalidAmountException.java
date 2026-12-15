package com.ledgerline.domain;

/**
 * A line amount that the ledger cannot store exactly: more than four decimal
 * places, or more digits before the point than the column holds. Rejected
 * before posting so the stored lines always sum to the same zero that was
 * checked. Surfaces to callers as HTTP 422 with code {@code invalid_amount}.
 */
public class InvalidAmountException extends InvalidJournalEntryException {

    public InvalidAmountException(String message) {
        super(message);
    }
}
