"""Amount in words for printed documents (English only; contract INV 1.3.0)."""

from decimal import ROUND_HALF_UP, Decimal

# Every amount the invoice model accepts: a calculated document total is at most 10^15.
MAX_WORDS_AMOUNT = Decimal(10) ** 15

ONES = ("Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
        "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen")
TENS = ("", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety")
WESTERN_SCALES = ((10 ** 12, "Trillion"), (10 ** 9, "Billion"), (10 ** 6, "Million"), (10 ** 3, "Thousand"))
INDIAN_SCALES = ((10 ** 7, "Crore"), (10 ** 5, "Lakh"), (10 ** 3, "Thousand"))

# (singular, plural). Codes without an entry print the code for the major unit and "Cents" for the minor unit.
MAJOR_UNIT_NAMES = {
    "USD": ("Dollar", "Dollars"), "CAD": ("Dollar", "Dollars"), "AUD": ("Dollar", "Dollars"), "SGD": ("Dollar", "Dollars"),
    "EUR": ("Euro", "Euros"), "GBP": ("Pound", "Pounds"), "JPY": ("Yen", "Yen"), "INR": ("Rupee", "Rupees"),
    "CHF": ("Franc", "Francs"), "AED": ("Dirham", "Dirhams"), "CNY": ("Yuan", "Yuan"), "KWD": ("Dinar", "Dinars"),
}
MINOR_UNIT_NAMES = {
    "USD": ("Cent", "Cents"), "CAD": ("Cent", "Cents"), "AUD": ("Cent", "Cents"), "SGD": ("Cent", "Cents"),
    "EUR": ("Cent", "Cents"), "GBP": ("Penny", "Pence"), "INR": ("Paisa", "Paise"), "CHF": ("Centime", "Centimes"),
    "AED": ("Fils", "Fils"), "CNY": ("Fen", "Fen"), "KWD": ("Fils", "Fils"),
}
DEFAULT_MINOR_UNIT = ("Cent", "Cents")


def _below_thousand(number):
    words = []
    if number >= 100:
        words += [ONES[number // 100], "Hundred"]
        number %= 100
    if number >= 20:
        words.append(TENS[number // 10])
        number %= 10
    if number or not words:
        words.append(ONES[number])
    return words


def _integer_words(number, scales):
    words = []
    for size, name in scales:
        if number >= size:
            words += _integer_words(number // size, scales) + [name]
            number %= size
    if number or not words:
        words += _below_thousand(number)
    return words


def _unit(names, count):
    return names[0] if count == 1 else names[1]


def amount_in_words(amount, currency, wording):
    """Spell `amount` in `currency`; `wording` is currency, western or indian."""
    if amount < 0 or amount > MAX_WORDS_AMOUNT:
        raise ValueError("The amount is outside the supported range.")
    indian = currency.grouping == "indian" if wording == "currency" else wording == "indian"
    scales = INDIAN_SCALES if indian else WESTERN_SCALES
    rounded = amount.quantize(Decimal(1).scaleb(-currency.precision), rounding=ROUND_HALF_UP)
    whole = int(rounded)
    minor = int((rounded - whole).scaleb(currency.precision))
    major_names = MAJOR_UNIT_NAMES.get(currency.code, (currency.code, currency.code))
    text = " ".join(_integer_words(whole, scales) + [_unit(major_names, whole)])
    if minor:
        minor_names = MINOR_UNIT_NAMES.get(currency.code, DEFAULT_MINOR_UNIT)
        text += " and " + " ".join(_integer_words(minor, scales) + [_unit(minor_names, minor)])
    return text + " Only"
