"""Amount in words: western and Indian scales, minor units and bounds (INV 1.3.0)."""

from decimal import Decimal

import pytest

from officekit.invoices.models import Currency
from officekit.invoices.words import MAX_WORDS_AMOUNT, MINOR_UNIT_NAMES, amount_in_words

USD = Currency()
INR = Currency(code="INR", name="Indian rupee", symbol="₹", grouping="indian")
JPY = Currency(code="JPY", name="Japanese yen", symbol="¥", precision=0)
KWD = Currency(code="KWD", name="Kuwaiti dinar", symbol="KWD", precision=3)
CUSTOM = Currency(code="XYZ", name="Custom", symbol="X")


def test_zero_one_and_teens():
    assert amount_in_words(Decimal("0"), USD, "western") == "Zero Dollars Only"
    assert amount_in_words(Decimal("1"), USD, "western") == "One Dollar Only"
    assert amount_in_words(Decimal("13.05"), USD, "western") == "Thirteen Dollars and Five Cents Only"
    assert amount_in_words(Decimal("19.01"), USD, "western") == "Nineteen Dollars and One Cent Only"
    assert amount_in_words(Decimal("0.50"), INR, "indian") == "Zero Rupees and Fifty Paise Only"


def test_tens_hundreds_and_western_scales():
    assert amount_in_words(Decimal("40"), USD, "western") == "Forty Dollars Only"
    assert amount_in_words(Decimal("123456.50"), USD, "western") == "One Hundred Twenty Three Thousand Four Hundred Fifty Six Dollars and Fifty Cents Only"
    assert amount_in_words(Decimal("2000000"), USD, "western") == "Two Million Dollars Only"
    assert amount_in_words(Decimal("3000000000"), USD, "western") == "Three Billion Dollars Only"
    assert amount_in_words(MAX_WORDS_AMOUNT, USD, "western") == "One Thousand Trillion Dollars Only"


def test_indian_lakh_and_crore_scales_and_the_approved_paise_wording():
    assert amount_in_words(Decimal("100000"), INR, "indian") == "One Lakh Rupees Only"
    assert amount_in_words(Decimal("10000000"), INR, "indian") == "One Crore Rupees Only"
    assert amount_in_words(Decimal("123456.50"), INR, "indian") == "One Lakh Twenty Three Thousand Four Hundred Fifty Six Rupees and Fifty Paise Only"
    assert amount_in_words(Decimal("0.01"), INR, "indian") == "Zero Rupees and One Paisa Only"
    assert amount_in_words(MAX_WORDS_AMOUNT, INR, "indian") == "Ten Crore Crore Rupees Only"


def test_currency_wording_follows_the_currency_grouping():
    assert amount_in_words(Decimal("100000"), INR, "currency") == "One Lakh Rupees Only"
    assert amount_in_words(Decimal("100000"), USD, "currency") == "One Hundred Thousand Dollars Only"
    assert amount_in_words(Decimal("100000"), INR, "western") == "One Hundred Thousand Rupees Only"


def test_minor_units_precision_zero_three_and_unknown_codes():
    assert amount_in_words(Decimal("1500"), JPY, "western") == "One Thousand Five Hundred Yen Only"
    assert amount_in_words(Decimal("1500.4"), JPY, "western") == "One Thousand Five Hundred Yen Only"
    assert amount_in_words(Decimal("1.250"), KWD, "western") == "One Dinar and Two Hundred Fifty Fils Only"
    assert amount_in_words(Decimal("2.01"), CUSTOM, "western") == "Two XYZ and One Cent Only"
    assert amount_in_words(Decimal("2.005"), USD, "western") == "Two Dollars and One Cent Only"
    assert MINOR_UNIT_NAMES["INR"] == ("Paisa", "Paise")


def test_amounts_outside_the_model_range_are_refused():
    for value in (MAX_WORDS_AMOUNT + 1, Decimal("-1")):
        with pytest.raises(ValueError):
            amount_in_words(value, USD, "western")
