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
