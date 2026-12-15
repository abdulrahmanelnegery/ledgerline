package com.ledgerline.service;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;

/**
 * A request to post one journal entry. Currency is per line so a mismatch can
 * be reported precisely; the domain factory rejects the entry if the lines
 * disagree or if a line does not match its account.
 */
public record PostEntryCommand(String description, List<Line> lines) {

    public record Line(Long accountId, BigDecimal amount, String currency) {
    }

    /**
     * SHA-256 of what the entry would post, stored next to an idempotency key
     * so a retry can be told apart from a different request that reuses the
     * key. Amounts are compared by value, so {@code 100} and {@code 100.00}
     * give the same fingerprint.
     */
    public String fingerprint() {
        StringBuilder canonical = new StringBuilder();
        canonical.append(description == null ? "" : description).append('\n');
        for (Line line : lines) {
            canonical.append(line.accountId()).append('|')
                    .append(line.amount().stripTrailingZeros().toPlainString()).append('|')
                    .append(line.currency()).append('\n');
        }
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(canonical.toString().getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is required by every Java runtime", impossible);
        }
    }
}
