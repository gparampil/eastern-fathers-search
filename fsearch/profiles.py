"""Per-volume structure profiles for the three pilot volumes.

The source files are PDF or web dumps with different layouts, so each profile
says where real text starts and stops. Every hand-set anchor carries a `check`
substring that must appear on that line: if the source file ever changes, the
build fails loudly instead of citing the wrong text.

Anchors (line numbers are 1-based, in the cleaned-of-nothing raw file):
  ("work", line, check, title_key)   begin a work (title_key looks up WORKS)
  ("skip", line, check)              begin editorial text that is never indexed
Text before the first anchor is skipped.
"""

# Volumes shown on the site. Everything else in PROFILES is split and tagged
# but staged: the browser index cannot carry them (search moves server-side).
LIVE = frozenset(["npnf1-09-chrysostom-priesthood", "npnf2-08-basil", "npnf2-13-ephrem-aphrahat"])

EXCLUSION_REASON = "Latin West (owner decision 2026-12-11)"
# Writers left out of the corpus, with a reason where it differs from the default.
# split.py drops any passage whose author is listed here.
EXCLUDED_AUTHORS = {name: EXCLUSION_REASON for name in [
    "Tertullian", "Cyprian", "Jerome", "Novatian", "Lactantius", "Rufinus",
    "Minucius Felix", "Commodian", "Arnobius", "Gennadius",
]}

CHRYSOSTOM = "npnf1-09-chrysostom-priesthood"
BASIL = "npnf2-08-basil"
EPHREM = "npnf2-13-ephrem-aphrahat"

# title_key -> (display title, work slug, extra unit patterns)
CHRYSOSTOM_WORKS = [
    ("treatise on the priesthood", "On the Priesthood", "priesthood"),
    ("exhortation to theodore", "Exhortation to Theodore after His Fall", "theodore"),
    ("letter to a young widow", "Letter to a Young Widow", "widow"),
    ("homilies on s. ignatius", "Homily on St. Ignatius", "ignatius"),
    ("holy martyr, s. babylas", "Homily on St. Babylas", "babylas"),
    ("concerning lowliness of mind", "Homily Concerning Lowliness of Mind", "lowliness"),
    ("instructions to catechumens", "Instructions to Catechumens", "catechumens"),
    ("power of demons", "Homilies Concerning the Power of Demons", "demons"),
    ("marcionists and manich", "Homily against Marcionists and Manichaeans", "marcionists"),
    ("paralytic", "Homily on the Paralytic Let Down Through the Roof", "paralytic"),
    ("not attended the assembly", "Homily to Those Who Had Not Attended the Assembly", "assembly"),
    ("publishing the errors", "Homily against Publishing the Errors of the Brethren", "errors"),
    ("eutropius", "Homilies on Eutropius", "eutropius"),
    ("no one can harm", "That No One Can Harm the Man Who Does Not Injure Himself", "harm"),
    ("letters to olympias", "Letters to Olympias", "olympias"),
    ("correspondence of st. chrysostom", "Correspondence with Innocent, Bishop of Rome", "innocent"),
    ("concerning the statues", "Homilies on the Statues", "statues"),
]

PROFILES = {
    CHRYSOSTOM: {
        "short": "npnf1-09",
        "style": "pdf",
        "author": "John Chrysostom",
        "author_short": "Chrysostom",
        "auto_rules": True,       # a work starts at each "title / ———" block
        "multiline_subtitle": True,
        "works": CHRYSOSTOM_WORKS,
        "skip_markers": [r"^St\. Chrysostom:$", r"^INTRODUCTION\b", r"^PREFACE\b",
                         r"^INDEXES?\b"],
        "anchors": [
            ("work", 7351, "on the holy martyr", "holy martyr, s. babylas"),
        ],
    },
    BASIL: {
        "short": "npnf2-08",
        "style": "pdf",
        "author": "Basil of Caesarea",
        "author_short": "Basil",
        "auto_rules": False,
        "works": [
            ("holy spirit", "On the Holy Spirit", "holy-spirit"),
            ("hexaemeron", "Hexaemeron (Homilies on the Six Days of Creation)", "hexaemeron"),
            ("letters", "Letters", "letters"),
        ],
        "anchors": [
            ("work", 4993, "Chapter I.", "holy spirit"),
            ("skip", 7795, "Introduction to the Hex", None),
            ("work", 7872, "Homily I.", "hexaemeron"),
            ("skip", 11109, "Introduction to the Letters", None),
            ("work", 11135, "Letter I.", "letters"),
            ("skip", 25217, "Indexes", None),
        ],
        "skip_markers": [],
    },
    EPHREM: {
        "short": "npnf2-13",
        "style": "plain",
        "footnote_digits": True,
        "renumber_on_reset": ["nativity"],
        "author": "Ephrem the Syrian",
        "author_short": "Ephrem",
        "auto_rules": False,
        "works": [
            ("nisibene", "Nisibene Hymns", "nisibene", "Hymn", "bare"),
            ("nativity", "Hymns on the Nativity", "nativity", "Hymn", "hymn"),
            ("epiphany", "Hymns for the Feast of the Epiphany", "epiphany", "Hymn", "bare"),
            ("pearl", "The Pearl: Seven Hymns on the Faith", "pearl", "Hymn", "hymn"),
            ("homilies", "Three Homilies", "homilies", "Homily", "titled"),
            ("aphrahat", "Select Demonstrations", "demonstrations", "Demonstration", "demo"),
        ],
        "anchors": [
            ("work", 493, "I.", "nisibene"),
            ("skip", 1749, "Nineteen Hymns", None),
            ("work", 1753, "Hymn I.", "nativity"),
            ("skip", 2707, "Fifteen Hymns", None),
            ("work", 2742, "I.", "epiphany"),
            ("skip", 3513, "The Pearl", None),
            ("work", 3530, "Hymn I.", "pearl"),
            ("skip", 3744, "Three Homilies", None),
            ("work", 3748, "On Our Lord.", "homilies"),
            ("skip", 3961, "=====", None),
            ("work", 3981, "Letter of an Inquirer", "aphrahat"),
        ],
        "skip_markers": [],
        "author_overrides": {"aphrahat": ("Aphrahat the Persian Sage", "Aphrahat")},
    },
}


def _chrys(short, works, anchors, extra=None):
    prof = {
        "short": short, "style": "pdf", "author": "John Chrysostom",
        "author_short": "Chrysostom", "auto_rules": False, "works": works,
        "anchors": anchors, "skip_markers": [], "implicit_first_section": "auto", "end_re": [r"^INDEX(ES)? OF SUBJECTS\.?$", r"^You might also enjoy these classic"],
    }
    prof.update(extra or {})
    return prof


PROFILES["npnf1-10-chrysostom-matthew"] = _chrys(
    "npnf1-10",
    [("matthew", "Homilies on the Gospel of St. Matthew", "matthew", "Homily", "generic")],
    [("work", 736, "Homily I.", "matthew")])

_CHRYS_TITLE = r"(?i)^((the )?homilies|commentary) of st\. john chrysostom,?$"


def _hw(key, name):
    return (key, "Homilies on %s" % name, key, "Homily", "generic")


for _slug, _short, _works, _start in [
    ("npnf1-11-chrysostom-acts-romans", "npnf1-11",
     [_hw("acts", "the Acts of the Apostles"), _hw("romans", "the Epistle to the Romans")], 600),
    ("npnf1-12-chrysostom-corinthians", "npnf1-12",
     [_hw("1corinthians", "the First Epistle to the Corinthians"),
      _hw("2corinthians", "the Second Epistle to the Corinthians")], 430),
    ("npnf1-13-chrysostom-galatians-philemon", "npnf1-13",
     [("galatians", "Commentary on the Epistle to the Galatians", "galatians", "Chapter", "generic"),
      _hw("ephesians", "the Epistle to the Ephesians"),
      _hw("philippians", "the Epistle to the Philippians"),
      _hw("colossians", "the Epistle to the Colossians"),
      _hw("1thessalonians", "the First Epistle to the Thessalonians"),
      _hw("2thessalonians", "the Second Epistle to the Thessalonians"),
      _hw("1timothy", "the First Epistle to Timothy"),
      _hw("2timothy", "the Second Epistle to Timothy"),
      _hw("titus", "the Epistle to Titus"),
      _hw("philemon", "the Epistle to Philemon")], 590),
    ("npnf1-14-chrysostom-john-hebrews", "npnf1-14",
     [_hw("john", "the Gospel of St. John"), _hw("hebrews", "the Epistle to the Hebrews")], 800),
]:
    PROFILES[_slug] = _chrys(_short, _works, [], {
        "sequential": True, "start_line": _start, "skip_markers": [_CHRYS_TITLE],
        "bracket_sections": _slug.endswith(("corinthians", "john-hebrews")),
    })


# slug -> (verdict, note). Verdicts: good / usable with issues / skipped.
STATUS = {
    "npnf1-09-chrysostom-priesthood": ("good", "Pilot volume, unchanged."),
    "npnf2-08-basil": ("good", "Pilot volume, unchanged."),
    "npnf2-13-ephrem-aphrahat": ("good", "Pilot volume, unchanged."),
    "npnf1-10-chrysostom-matthew": ("usable with issues", "90 homilies in order, printed sections numbered. The source lost the headings of Homilies 53, 54, 58 and 79 (and part of the text of 52 and 53), so their text sits under the preceding homily's citation. Words are sometimes glued where footnote markers were removed."),
    "npnf1-11-chrysostom-acts-romans": ("good", "Acts 1-55 and Romans 1-32. No printed section numbers, so citations use paragraph counts. Each homily's Argument and the translators' prefaces are left out."),
    "npnf1-12-chrysostom-corinthians": ("good", "1 Corinthians 1-44 and 2 Corinthians 1-30, printed sections numbered. Arguments and prefaces left out."),
    "npnf1-13-chrysostom-galatians-philemon": ("good", "Commentary on Galatians (chapters 1-6) and the homilies on Ephesians through Philemon. Arguments, prefaces and the Greek indexes left out. Paragraph citations."),
    "npnf1-14-chrysostom-john-hebrews": ("good", "John 1-88 and Hebrews 1-34, printed sections numbered. Arguments and prefaces left out."),
}
