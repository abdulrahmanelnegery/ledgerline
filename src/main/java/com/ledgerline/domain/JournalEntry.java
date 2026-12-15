package com.ledgerline.domain;

import jakarta.persistence.CascadeType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.OneToMany;
import jakarta.persistence.Table;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * A balanced transaction: two or more lines whose signed amounts sum to exactly
 * zero, all in one currency.
 *
 * <p>The invariant is enforced in {@link #create}, not only by a database
 * check, so an unbalanced entry cannot be constructed in memory. Callers that
 * catch {@link InvalidJournalEntryException} translate it to HTTP 422.
 */
@Entity
@Table(name = "journal_entry")
public class JournalEntry {

    /** Decimal places a line amount may carry; matches {@code numeric(19, 4)}. */
    public static final int AMOUNT_SCALE = 4;

    /** Digits allowed before the decimal point; 19 total minus {@link #AMOUNT_SCALE}. */
    public static final int AMOUNT_INTEGER_DIGITS = 15;

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(length = 500)
    private String description;

    @Column(nullable = false, length = 3)
    private String currency;

    @Column(name = "posted_at", nullable = false)
    private Instant postedAt;

    @OneToMany(mappedBy = "entry", cascade = CascadeType.ALL, orphanRemoval = true)
    private List<JournalLine> lines = new ArrayList<>();

    protected JournalEntry() {
        // for JPA
    }

    private JournalEntry(String description, String currency) {
        this.description = description;
        this.currency = currency;
        this.postedAt = Instant.now();
    }

    /**
     * Build a balanced entry or fail. Checks, in order: at least two lines,
     * every amount fits the stored column exactly, one shared currency that
     * also matches every account, and a signed line total of exactly zero.
     *
     * <p>The fit check comes first because the database keeps four decimal
     * places: three lines of 0.00005, 0.00005 and -0.0001 balance here but
     * would be stored as 0.0001, 0.0001 and -0.0001, which does not.
     */
    public static JournalEntry create(String description, List<PostingLine> postings) {
        if (postings == null || postings.size() < 2) {
            throw new InvalidJournalEntryException("a journal entry needs at least two lines");
        }

        for (PostingLine posting : postings) {
            requireStorable(posting.money().amount());
        }

        String currency = postings.get(0).money().currency();
        for (PostingLine posting : postings) {
            if (!posting.money().currency().equals(currency)) {
                throw new InvalidJournalEntryException(
                        "all lines must use the same currency, found " + currency
                                + " and " + posting.money().currency());
            }
            if (!posting.account().getCurrency().equals(currency)) {
                throw new InvalidJournalEntryException(
                        "line currency " + currency + " does not match account "
                                + posting.account().getId() + " (" + posting.account().getCurrency() + ")");
            }
        }

        BigDecimal signedSum = postings.stream()
                .map(posting -> posting.money().amount())
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        if (signedSum.signum() != 0) {
            throw new InvalidJournalEntryException(
                    "entry does not balance, signed sum of lines is " + signedSum.toPlainString());
        }

        JournalEntry entry = new JournalEntry(description, currency);
        for (PostingLine posting : postings) {
            BigDecimal stored = posting.money().amount().setScale(AMOUNT_SCALE);
            entry.lines.add(new JournalLine(entry, posting.account(), stored));
        }
        return entry;
    }

    private static void requireStorable(BigDecimal amount) {
        BigDecimal normalized = amount.stripTrailingZeros();
        if (normalized.scale() > AMOUNT_SCALE) {
            throw new InvalidAmountException(
                    "amount " + amount.toPlainString() + " has more than " + AMOUNT_SCALE + " decimal places");
        }
        int integerDigits = normalized.precision() - normalized.scale();
        if (integerDigits > AMOUNT_INTEGER_DIGITS) {
            throw new InvalidAmountException(
                    "amount " + amount.toPlainString() + " has more than " + AMOUNT_INTEGER_DIGITS
                            + " digits before the decimal point");
        }
    }

    public Long getId() {
        return id;
    }

    public String getDescription() {
        return description;
    }

    public String getCurrency() {
        return currency;
    }

    public Instant getPostedAt() {
        return postedAt;
    }

    public List<JournalLine> getLines() {
        return List.copyOf(lines);
    }
}
