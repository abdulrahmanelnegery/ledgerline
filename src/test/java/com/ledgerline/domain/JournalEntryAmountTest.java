package com.ledgerline.domain;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Amounts must fit {@code numeric(19, 4)} exactly. Otherwise an entry that
 * balances in memory can be rounded into one that does not balance on disk.
 */
class JournalEntryAmountTest {

    private final Account cash = new Account("Cash", "USD", AccountType.ASSET);
    private final Account bank = new Account("Bank", "USD", AccountType.ASSET);
    private final Account sales = new Account("Sales", "USD", AccountType.REVENUE);

    @Test
    void anEntryThatOnlyBalancesBeforeRoundingIsRejected() {
        // 0.00005 + 0.00005 - 0.0001 = 0, but stored at 4 places it is 0.0001.
        assertThatThrownBy(() -> JournalEntry.create("rounding", List.of(
                new PostingLine(cash, Money.of("0.00005", "USD")),
                new PostingLine(bank, Money.of("0.00005", "USD")),
                new PostingLine(sales, Money.of("-0.0001", "USD")))))
                .isInstanceOf(InvalidAmountException.class)
                .hasMessageContaining("more than 4 decimal places");
    }

    @Test
    void anAmountTooLargeForTheColumnIsRejected() {
        assertThatThrownBy(() -> JournalEntry.create("too big", List.of(
                new PostingLine(cash, Money.of("10000000000000000", "USD")),
                new PostingLine(sales, Money.of("-10000000000000000", "USD")))))
                .isInstanceOf(InvalidAmountException.class)
                .hasMessageContaining("more than 15 digits");
    }

    @Test
    void trailingZerosBeyondFourPlacesAreAccepted() {
        JournalEntry entry = JournalEntry.create("zeros", List.of(
                new PostingLine(cash, Money.of("12.500000", "USD")),
                new PostingLine(sales, Money.of("-12.5", "USD"))));

        assertThat(entry.getLines()).hasSize(2);
    }

    @Test
    void theLargestStorableAmountIsAccepted() {
        JournalEntry entry = JournalEntry.create("max", List.of(
                new PostingLine(cash, Money.of("999999999999999.9999", "USD")),
                new PostingLine(sales, Money.of("-999999999999999.9999", "USD"))));

        assertThat(entry.getLines()).hasSize(2);
    }

    @Test
    void linesAreKeptAtTheStoredScaleSoTheResponseMatchesTheDatabase() {
        JournalEntry entry = JournalEntry.create("scale", List.of(
                new PostingLine(cash, Money.of("5", "USD")),
                new PostingLine(sales, Money.of("-5", "USD"))));

        assertThat(entry.getLines())
                .extracting(JournalLine::getAmount)
                .containsExactly(new BigDecimal("5.0000"), new BigDecimal("-5.0000"));
    }
}
