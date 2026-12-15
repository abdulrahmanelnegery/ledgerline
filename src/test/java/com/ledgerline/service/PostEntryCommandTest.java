package com.ledgerline.service;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class PostEntryCommandTest {

    private static PostEntryCommand command(String description, String debit, String credit) {
        return new PostEntryCommand(description, List.of(
                new PostEntryCommand.Line(1L, new BigDecimal(debit), "USD"),
                new PostEntryCommand.Line(2L, new BigDecimal(credit), "USD")));
    }

    @Test
    void theSameAmountWrittenDifferentlyGivesTheSameFingerprint() {
        assertThat(command("sale", "100", "-100").fingerprint())
                .isEqualTo(command("sale", "100.00", "-100.0").fingerprint());
    }

    @Test
    void aDifferentAmountGivesADifferentFingerprint() {
        assertThat(command("sale", "100", "-100").fingerprint())
                .isNotEqualTo(command("sale", "900", "-900").fingerprint());
    }

    @Test
    void aDifferentDescriptionGivesADifferentFingerprint() {
        assertThat(command("sale", "100", "-100").fingerprint())
                .isNotEqualTo(command("refund", "100", "-100").fingerprint());
    }

    @Test
    void theFingerprintIsAHexSha256() {
        assertThat(command(null, "1", "-1").fingerprint()).matches("[0-9a-f]{64}");
    }
}
