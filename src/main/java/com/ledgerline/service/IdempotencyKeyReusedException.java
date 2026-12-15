package com.ledgerline.service;

/**
 * An {@code Idempotency-Key} that already belongs to an entry was sent with a
 * different request. Returning the old entry would hide a client bug, so the
 * request is refused instead. Surfaces as HTTP 409.
 */
public class IdempotencyKeyReusedException extends RuntimeException {

    public IdempotencyKeyReusedException(String key) {
        super("idempotency key " + key + " was already used for a different request");
    }
}
