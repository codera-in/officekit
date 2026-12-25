"""Naming rules for Rename files › By content: is a name random, does it match the contents, and what to call it.

Pure functions over short strings. The text comes from files the person downloaded, so it is untrusted: every
suggested name goes through ``clean_stem`` and carries only words and dates found in the file.
"""

import re
import unicodedata
from datetime import date

MAX_STEM_CHARACTERS = 80
MIN_WORDS_TO_COMPARE = 8
MAX_YEARS_AHEAD = 5
DATE_WINDOW_CHARACTERS = 1500
MAX_DATED_LINE_WORDS = 6
_PERSONAL_KIND = re.compile(r'\b(?:resume|résumé|cv|curriculum vitae|lebenslauf|cover letter)\b')

# Words that say nothing about what a file is.
GENERIC_WORDS = frozenset('''
    archive attachment attachments copy data doc docs document documents docx download downloaded downloads draft dsc export exported
    file files final image images img index item kopie latest mail message mov new noname output page pages pdf photo photos
    picture pictures png print printout received report result results save saved scan scanned scans screen screenshot
    screenshots sheet shot slide slides temp test text tmp unbenannt unknown unnamed untitled upload uploaded version whatsapp
'''.split())
STOP_WORDS = frozenset('''
    about all and are but can das der die for from had has have het les not our out that the their this und von was were
    will with you your
'''.split())
MONTH_NAMES = ('january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december')
MONTHS = {name[:3]: index for index, name in enumerate(MONTH_NAMES, 1)}
_CALENDAR_WORDS = frozenset(MONTH_NAMES) | frozenset(MONTHS) | {'sept'}
_LEGAL_SUFFIX = re.compile(r'[\s,]+(?:ltd|limited|inc|incorporated|llc|plc|gmbh|ag|corp|corporation|pvt ltd|private limited|b\.?v|s\.?a)\.?$', re.I)
_JUNK_TITLE = re.compile(r'^(?:untitled|presentation|powerpoint presentation|slide|sheet|book|document|title|word|layout|print)?\s*\d*$', re.I)
_TITLE_PREFIX = re.compile(r'^microsoft (?:word|excel|powerpoint)\s*-\s*', re.I)
_FILE_SUFFIX = re.compile(r'\.(?:docx?|xlsx?|pptx?|pdf|indd|qxd|rtf|txt|html?|odt|pages|tex|dvi|ai)$', re.I)

# Whole month names and their short forms only: "Marketing 2026" is not March.
_MONTH = (r'(?=(?:january?|february?|march|april|june?|juni|july?|juli|august|sept|september|october|november|december|[a-z]{3})\b)'
          r'(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]{0,6}\.?')
_DATE_PATTERNS = (
    ('ymd', re.compile(r'(?<!\d)(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)')),
    ('dmy_name', re.compile(rf'(?<!\d)(\d{{1,2}})(?:st|nd|rd|th|\.)?[\s-]+(?:of\s+)?{_MONTH}[\s,-]+(\d{{4}})(?!\d)', re.I)),
    ('mdy_name', re.compile(rf'\b{_MONTH}\s+(\d{{1,2}})(?:st|nd|rd|th)?,?\s+(\d{{4}})(?!\d)', re.I)),
    ('numeric', re.compile(r'(?<![\d/.-])(\d{1,2})([./-])(\d{1,2})\2(\d{4})(?!\d)')),
    ('quarter', re.compile(r'\bQ([1-4])[\s/-]*(\d{4})(?!\d)', re.I)),
    ('month', re.compile(rf'\b{_MONTH}\s+(\d{{4}})(?!\d)', re.I)),
)
_GOOD_CUE = re.compile(r'(?:dated?|issued|period|made on|as of|datum|zeitraum|fecha|statement)\W*(?:\w+\W+){0,2}$', re.I)
_BAD_CUE = re.compile(r'(?:birth|born|dob|due|expir\w*|valid|until|printed|before|pay by)\W*(?:\w+\W+){0,2}$', re.I)
_RANGE_JOIN = re.compile(r'^\s*(?:to|-|–|—|until|through|bis)\s*$', re.I)


def words(text):
    """Lowercase runs of letters. CamelCase and digits split words; accents and other scripts are kept."""
    spaced = re.sub(r'(?<=[a-z])(?=[A-Z])', ' ', unicodedata.normalize('NFC', text))
    return [word.casefold() for word in re.findall(r'[^\W\d_]+', spaced)]


def _pronounceable(word):
    if not word.isascii():
        return True
    longest = max((len(run) for run in re.split(r'[aeiouy]+', word)), default=0)
    return bool(re.search(r'[aeiouy]', word)) and longest <= 5


def meaningful_words(stem):
    """The words of a file name that say something: no filler, no codes, no hashes."""
    found = []
    for chunk in re.split(r'[\s_\-.,()\[\]+&~]+', stem):
        if not chunk:
            continue
        has_digit = any(character.isdigit() for character in chunk)
        if has_digit and re.fullmatch(r'[0-9a-fA-F]{6,}', chunk):
            continue
        if has_digit and len(re.findall(r'\d+|\D+', chunk)) >= 4:
            continue
        # A long run that keeps changing case is an identifier (xKqTzPwRb), not CamelCase words.
        if len(chunk) >= 8 and len(re.findall(r'[A-Z][a-z]{0,2}(?=[A-Z]|$)', chunk)) >= 3 and not chunk.isupper():
            continue
        for word in words(chunk):
            minimum = 3 if word.isascii() else 1
            if len(word) >= minimum and word not in GENERIC_WORDS and word not in STOP_WORDS and word not in _CALENDAR_WORDS and _pronounceable(word):
                found.append(word)
    return found


def is_random_name(stem):
    return not meaningful_words(stem)


def _same_word(first, second):
    if first == second:
        return True
    shorter, longer = sorted((first, second), key=len)
    if len(shorter) >= 4 and shorter in longer:
        return True
    return len(shorter) >= 6 and shorter[:5] == longer[:5]


def matches_contents(stem, contents):
    """Whether the name shares one meaningful word with the contents, or there is too little text to say it does not."""
    known = {word for word in words(contents) if len(word) >= 3 or not word.isascii()} - STOP_WORDS
    if len(known) < MIN_WORDS_TO_COMPARE:
        return True
    named = meaningful_words(stem)
    initials = ''.join(word[0] for word in words(contents[:200]))
    return any(_same_word(name, word) for name in named for word in known) or any(len(name) <= 5 and name in initials for name in named)


def clean_stem(text):
    """A safe, tidy file name without its extension, or '' when nothing usable is left."""
    text = unicodedata.normalize('NFC', text)
    # Control and format characters go first: a right-to-left override can disguise the extension.
    text = ''.join(' ' if unicodedata.category(character) in {'Cc', 'Zl', 'Zp'} else character
                   for character in text if unicodedata.category(character) not in {'Cf', 'Cs', 'Co', 'Cn'})
    text = re.sub(r'[\\/:*?"<>|]+', ' ', text)
    text = re.sub(r'\s+', ' ', text).strip(' .,;-_–—')
    if len(text) > MAX_STEM_CHARACTERS:
        text = text[:MAX_STEM_CHARACTERS + 1].rsplit(' ', 1)[0][:MAX_STEM_CHARACTERS]
    while len(text.encode('utf-8')) > 200:
        text = text[:-1]
    return text.strip(' .,;-_–—')


def usable_title(title, contents=''):
    """A document's own title when it says something and, where there is text, agrees with it. Else ''."""
    title = _FILE_SUFFIX.sub('', _TITLE_PREFIX.sub('', ' '.join(str(title or '').split())))
    cleaned = clean_stem(title)
    if not cleaned or _JUNK_TITLE.match(cleaned) or is_random_name(cleaned):
        return ''
    if len(meaningful_words(cleaned)) < 2 and len(cleaned) < 8:
        return ''
    # Templates leave the title of another document behind.
    return cleaned if matches_contents(cleaned, contents) else ''


# A bullet, a task box, a numbered item or a quote: one entry of a list, not what the file is about.
_LIST_ITEM = re.compile(r'\s*(?:[-*+•‣◦–—>]|\[[ xX]?\]|\(?(?:\d{1,3}|[a-zA-Z])[.)])\s')


def first_line_title(contents, is_table=False):
    """The first line that reads like a heading, for when the language model cannot help. A table's rows are data, so
    only a line without separators can name one."""
    for line in contents.splitlines()[:8]:
        if _LIST_ITEM.match(line) or (is_table and re.search(r'[,;\t|]', line)):
            continue
        line = ' '.join(line.split())
        if 2 <= len(line.split()) <= 10 and len(line) <= 80 and len(meaningful_words(line)) >= 2 and not line.endswith((',', ';')):
            return clean_stem(line)
    return ''


def _parse(kind, match):
    """(year, month, day) with 0 for an unknown part; quarters are ('Q', year, quarter)."""
    group = match.groups()
    if kind == 'ymd':
        return int(group[0]), int(group[1]), int(group[2])
    if kind == 'dmy_name':
        return int(group[2]), MONTHS[group[1].lower()], int(group[0])
    if kind == 'mdy_name':
        return int(group[2]), MONTHS[group[0].lower()], int(group[1])
    if kind == 'month':
        return int(group[1]), MONTHS[group[0].lower()], 0
    if kind == 'numeric':
        first, second, year = int(group[0]), int(group[2]), int(group[3])
        if group[1] == '.' or first > 12 or first == second:
            return year, second, first
        # 03/04/2026 is two different days depending on the country, so only the clear ones count.
        return (year, first, second) if second > 12 else None
    return 'Q', int(group[1]), int(group[0])


def _valid(value):
    if value is None:
        return False
    year = value[1] if value[0] == 'Q' else value[0]
    if not 1970 <= year <= date.today().year + MAX_YEARS_AHEAD:
        return False
    if value[0] == 'Q':
        return True
    try:
        date(year, value[1], value[2] or 1)
    except ValueError:
        return False
    return True


def _line_words(contents, position):
    end = contents.find('\n', position)
    return len(contents[contents.rfind('\n', 0, position) + 1:end if end >= 0 else None].split())


def find_date(contents):
    """The date a document is about as YYYY-MM-DD, YYYY-MM or YYYY-Qn, read from its text. '' when unclear."""
    contents = contents[:DATE_WINDOW_CHARACTERS]
    found, taken = [], []
    for kind, pattern in _DATE_PATTERNS:
        for match in pattern.finditer(contents):
            if any(match.start() < end and start < match.end() for start, end in taken):
                continue
            taken.append(match.span())
            value = _parse(kind, match)
            # "Move the launch to March 2027" mentions a month; "Report, March 2026" is dated by one.
            if kind == 'month' and not _GOOD_CUE.search(contents[max(0, match.start() - 40):match.start()]) and _line_words(contents, match.start()) > MAX_DATED_LINE_WORDS:
                continue
            if _valid(value):
                found.append((match.start(), match.end(), value))
    found.sort()
    kept = [entry for entry in found if not _BAD_CUE.search(contents[max(0, entry[0] - 40):entry[0]])]
    if not kept:
        return ''
    chosen = next((index for index, entry in enumerate(kept) if _GOOD_CUE.search(contents[max(0, entry[0] - 40):entry[0]])), 0)
    start, end, value = kept[chosen]
    if value[0] == 'Q':
        return f'{value[1]}-Q{value[2]}'
    if chosen + 1 < len(kept):
        following = kept[chosen + 1]
        # "1 October 2026 to 31 October 2026" is a month, not its first day.
        if _RANGE_JOIN.match(contents[end:following[0]]) and following[2][:2] == value[:2]:
            return f'{value[0]}-{value[1]:02d}'
    return f'{value[0]}-{value[1]:02d}-{value[2]:02d}' if value[2] else f'{value[0]}-{value[1]:02d}'


def _grounded(phrase, known):
    """The phrase without any word or number the file does not contain."""
    kept = []
    for part in str(phrase or '').split():
        if all(word in known for word in [*words(part), *re.findall(r'\d+', part)]):
            kept.append(part)
    return ' '.join(kept)


def _without_dates(phrase):
    for _kind, pattern in _DATE_PATTERNS:
        phrase = pattern.sub(' ', phrase)
    return re.sub(r'\s+(?:for|from|of|to|on|in|the|and|,)*\s*$', '', ' '.join(phrase.split()), flags=re.I)


def _calm(phrase):
    """ACME CLOUD SERVICES becomes Acme Cloud Services; short capitals such as IBM stay."""
    phrase = ' '.join(part.capitalize() if part.isupper() and len(part) > 3 else part for part in phrase.split())
    return phrase[:1].upper() + phrase[1:]


def name_from_description(description, contents, is_table=False):
    """Name, then date (owner choice): "Northwind Bank statement 2026-10". '' when the answer is not backed by the text."""
    known = {*words(contents), *re.findall(r'\d+', contents)}
    organisation = _LEGAL_SUFFIX.sub('', clean_stem(_grounded(description.get('organisation'), known)))
    topic = clean_stem(_without_dates(_grounded(description.get('topic'), known)))
    # The sort of document may be the model's own word, but never with a number of its own.
    kind = ' '.join(part for part in str(description.get('kind') or '').split() if set(re.findall(r'\d+', part)) <= known)
    kind = clean_stem(kind).lower()
    if len(kind.split()) > 4:
        kind = ''
    if kind and not _CALENDAR_WORDS.isdisjoint(words(kind)):
        kind = ''
    if _PERSONAL_KIND.search(kind):
        # Schools and employers in a resume are not who it is from.
        organisation = clean_stem(_grounded(description.get('person'), known))
    if is_table:
        # Rows hold data: a region or customer in them did not issue the file.
        organisation = ''
    # A row of column headings is not a title; what sort of table it is says more.
    if topic.count(',') >= 2:
        topic = kind if meaningful_words(kind) else topic.replace(',', '')
    subject = organisation if meaningful_words(organisation) else topic
    if not meaningful_words(subject):
        return ''
    have = set(words(subject))
    if subject == organisation or len(subject.split()) < 3:
        extra = ' '.join(part for part in kind.split() if not set(words(part)) <= have)
        # An organisation alone does not say what the file is.
        if not extra and subject == organisation:
            extra = topic if topic.casefold() != organisation.casefold() else ''
        subject = f'{subject} {extra}'
    return with_date(_calm(subject.strip()), contents)


def with_date(stem, contents):
    when = find_date(contents)
    stem = clean_stem(stem)
    if not stem or not when or when[:4] in stem:
        return stem
    return f'{clean_stem(stem[:MAX_STEM_CHARACTERS - len(when) - 1])} {when}'


def unique_name(stem, extension, taken):
    """The first free name in a folder: "Notes.pdf", then "Notes 2.pdf". ``taken`` holds casefolded names and is updated."""
    number = 1
    while True:
        name = f'{stem}{extension}' if number == 1 else f'{stem} {number}{extension}'
        if name.casefold() not in taken:
            taken.add(name.casefold())
            return name
        number += 1
