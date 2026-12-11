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
# Further Latin writers found in the volumes (added by the splitter run, for the owner to confirm).
EXCLUDED_AUTHORS.update({
    "Constantine the Great": EXCLUSION_REASON + ": Oration to the Assembly of the Saints, written in Latin and translated into Greek by Eusebius's court translators",
})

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
    "npnf2-04-athanasius": ("usable with issues", "15 works by Athanasius split by printed section or chapter, with the editor's section summaries dropped from the text and kept as unit titles when short. Left out: the editorial prolegomena and introductions, and the short documents by others between De Incarnatione and the Apology (Deposition of Arius, Letter of Eusebius, Statement of Faith, In Illud Omnia, Encyclical). The Defence against the Arians quotes long letters of Julius, the Council of Sardica and others under Athanasius's name (flagged for the owner). Some bracketed editor's notes remain at the ends of works; sections after the first often carry no printed number, so they cite by paragraph."),
    "npnf2-05-gregory-nyssa": ("usable with issues", "Against Eunomius by book and section; Making of Man, Virginity and the Great Catechism by chapter; Letters by number; the other treatises by paragraph. Editor's prolegomena, prefaces and summaries left out, as are Gregory's two prefatory letters to Against Eunomius. Some bracketed editor's notes remain."),
    "npnf2-07-cyril-gregory-nazianzen": ("good", "Cyril of Jerusalem: Procatechesis, Catechetical Lectures 1-18 and Mystagogic Lectures 19-23, by printed section. Gregory of Nazianzus: 23 select Orations by section and 92 select Letters. Prolegomena and the editors' introductions left out. The Appendix to Lecture IX is editorial and omitted."),
    "npnf1-10-chrysostom-matthew": ("usable with issues", "90 homilies in order, printed sections numbered. The source lost the headings of Homilies 53, 54, 58 and 79 (and part of the text of 52 and 53), so their text sits under the preceding homily's citation. Words are sometimes glued where footnote markers were removed."),
    "npnf1-11-chrysostom-acts-romans": ("good", "Acts 1-55 and Romans 1-32. No printed section numbers, so citations use paragraph counts. Each homily's Argument and the translators' prefaces are left out."),
    "npnf1-12-chrysostom-corinthians": ("good", "1 Corinthians 1-44 and 2 Corinthians 1-30, printed sections numbered. Arguments and prefaces left out."),
    "npnf1-13-chrysostom-galatians-philemon": ("good", "Commentary on Galatians (chapters 1-6) and the homilies on Ephesians through Philemon. Arguments, prefaces and the Greek indexes left out. Paragraph citations."),
    "npnf1-14-chrysostom-john-hebrews": ("good", "John 1-88 and Hebrews 1-34, printed sections numbered. Arguments and prefaces left out."),
}


ATHANASIUS_WORKS = [
    ("cg", "Against the Heathen", "against-the-heathen", "Section", "sect"),
    ("inc", "On the Incarnation of the Word", "incarnation", "Section", "sect"),
    ("apol", "Defence against the Arians (Apologia contra Arianos)", "defence-against-arians", "Chapter", "chapdash"),
    ("decr", "Defence of the Nicene Definition (De Decretis)", "de-decretis", "Chapter", "chapdash"),
    ("dion", "On the Opinion of Dionysius (De Sententia Dionysii)", "dionysius", "Section", "generic"),
    ("antony", "Life of Antony", "life-of-antony", "Section", "generic"),
    ("episc", "Letter to the Bishops of Egypt and Libya", "bishops-egypt-libya", "Section", "generic"),
    ("const", "Defence before Constantius", "to-constantius", "Section", "generic"),
    ("flight", "Defence of His Flight", "flight", "Section", "generic"),
    ("hist", "History of the Arians", "history-of-arians", "Section", "generic"),
    ("disc", "Four Discourses against the Arians", "discourses", "Chapter", "chapdash"),
    ("syn", "On the Councils of Ariminum and Seleucia (De Synodis)", "de-synodis", "Section", "generic"),
    ("tomus", "Tome to the People of Antioch", "tomus", "Section", "generic"),
    ("afros", "Letter to the Bishops of Africa", "to-africa", "Section", "generic"),
    ("letters", "Letters", "letters", "Letter", "letterdash"),
]

PROFILES["npnf2-04-athanasius"] = {
    "short": "npnf2-04", "style": "pdf", "author": "Athanasius of Alexandria",
    "author_short": "Athanasius", "auto_rules": False, "works": ATHANASIUS_WORKS,
    "implicit_first_section": "auto", "skip_markers": [],
    "drop_lines": r"^(Part [IVX]+\.?|Discourse [IVX]+\.?)$",
    "anchors": [
        ("work", 8639, "Against the Heathen.", "cg"),
        ("skip", 10420, "Introduction to the Treatise", None),
        ("work", 10825, "On the Incarnation of the Word.", "inc"),
        ("skip", 12938, "Deposition of Arius", None),
        ("work", 14663, "Defence Against the Arians.", "apol"),
        ("skip", 17764, "Introduction to de Decretis", None),
        ("work", 17827, "De Decretis", "decr"),
        ("skip", 19035, "Introduction to the de Sententia", None),
        ("work", 19201, "On the Opinion of Dionysius.", "dion"),
        ("skip", 19908, "Introduction to Vita", None),
        ("work", 20355, "Life of Antony.", "antony"),
        ("skip", 22175, "Introduction to Ad Episcopos", None),
        ("work", 22226, "To the Bishops of Egypt.", "episc"),
        ("skip", 23035, "Introduction to Apologia Ad Constantium", None),
        ("work", 23117, "Defence Before Constantius.", "const"),
        ("skip", 24128, "Introduction to Apologia de Fuga", None),
        ("work", 24194, "Defence of His Flight.", "flight"),
        ("skip", 24898, "Introduction to Historia", None),
        ("work", 25118, "History of the Arians.", "hist"),
        ("skip", 27194, "Introduction to Four Discourses", None),
        ("work", 27370, "Four Discourses Against the Arians.", "disc"),
        ("skip", 35963, "Introduction to de Synodis", None),
        ("work", 36179, "Councils of Ariminum and Seleucia.", "syn"),
        ("skip", 38112, "Introduction to Tomus", None),
        ("work", 38206, "Tome or Synodal Letter", "tomus"),
        ("skip", 38437, "Appendix.", None),
        ("work", 38594, "To the Bishops of Africa.", "afros"),
        ("skip", 38930, "Letters of Athanasius,", None),
        ("work", 40645, "Letter I.", "letters"),
        ("skip", 45500, "Indexes", None),
    ],
}


NYSSA_WORKS = [
    ("eun", "Against Eunomius", "against-eunomius", "Section", "sect"),
    ("eun2", "Answer to Eunomius' Second Book", "answer-to-eunomius", "Section", "generic"),
    ("spirit", "On the Holy Spirit, against the Followers of Macedonius", "holy-spirit", "Section", "generic"),
    ("trinity", "On the Holy Trinity, and of the Godhead of the Holy Spirit", "holy-trinity", "Section", "generic"),
    ("gods", "On “Not Three Gods”", "not-three-gods", "Section", "generic"),
    ("faith", "On the Faith", "on-the-faith", "Section", "generic"),
    ("virginity", "On Virginity", "virginity", "Chapter", "generic"),
    ("infants", "On Infants' Early Deaths", "infants", "Section", "generic"),
    ("pilgrim", "On Pilgrimages", "pilgrimages", "Section", "generic"),
    ("man", "On the Making of Man", "making-of-man", "Chapter", "romtitle"),
    ("soul", "On the Soul and the Resurrection", "soul-resurrection", "Section", "generic"),
    ("catechism", "The Great Catechism", "great-catechism", "Chapter", "generic"),
    ("meletius", "Funeral Oration on Meletius", "meletius", "Section", "generic"),
    ("lights", "On the Baptism of Christ (Sermon for the Day of the Lights)", "baptism-of-christ", "Section", "generic"),
    ("letters", "Letters", "letters", "Letter", "letterdash"),
]

PROFILES["npnf2-05-gregory-nyssa"] = {
    "short": "npnf2-05", "style": "pdf", "author": "Gregory of Nyssa",
    "author_short": "Gregory of Nyssa", "auto_rules": False, "works": NYSSA_WORKS,
    "implicit_first_section": "auto", "skip_markers": [], "prefix_kinds": ("book",),
    "anchors": [
        ("work", 3177, "Book I.", "eun"),
        ("skip", 17003, "Introduction to", None),
        ("work", 17087, "Answer to Eunomius", "eun2"),
        ("skip", 21320, "On the Holy Spirit.", None),
        ("work", 21321, "Against the Followers of Macedonius.", "spirit"),
        ("work", 22001, "On the Holy Trinity", "trinity"),
        ("work", 22263, "Not Three Gods", "gods"),
        ("work", 22653, "On the Faith.", "faith"),
        ("skip", 22795, "Ascetic and Moral", None),
        ("work", 22908, "Chapter I.", "virginity"),
        ("work", 24708, "On Infants", "infants"),
        ("work", 25315, "On Pilgrimages.", "pilgrim"),
        ("skip", 25431, "Philosophical Works", None),
        ("work", 25610, "Wherein is a partial inquiry", "man"),
        ("work", 28364, "On the Soul and the Resurrection.", "soul"),
        ("skip", 30679, "Apologetic Works", None),
        ("work", 30841, "Prologue.", "catechism"),
        ("skip", 33100, "Oratorical Works", None),
        ("work", 33106, "Funeral Oration on Meletius.", "meletius"),
        ("work", 33375, "A Sermon for the Day of the Lights.", "lights"),
        ("skip", 33810, "Letters.", None),
        ("work", 33818, "Letter I.", "letters"),
        ("skip", 35132, "Indexes", None),
    ],
}


PROFILES["npnf2-07-cyril-gregory-nazianzen"] = {
    "short": "npnf2-07", "style": "pdf", "author": "Gregory of Nazianzus",
    "author_short": "Gregory of Nazianzus", "auto_rules": False,
    "implicit_first_section": "auto", "resume_on_unit": True,
    "works": [
        ("cyril1", "Catechetical Lectures", "catechetical-lectures", "Lecture", "lecture"),
        ("cyril2", "Mystagogic Lectures (Lectures to the Newly Baptized)", "mystagogic-lectures", "Lecture", "lecture"),
        ("orations", "Select Orations", "orations", "Oration", "oration"),
        ("letters", "Select Letters", "letters", "Letter", "epistle"),
    ],
    "author_overrides": {"cyril1": ("Cyril of Jerusalem", "Cyril of Jerusalem"),
                         "cyril2": ("Cyril of Jerusalem", "Cyril of Jerusalem")},
    "unit_alias": {r"^PROCATECHESIS,?$": ("procatechesis", 0, "Procatechesis"),
                   r"^FIRST CATECHETICAL LECTURE$": ("lecture", 1, "Lecture 1")},
    "skip_markers": [r"^Introduction to (the )?(“Theological” )?Orations?\b",
                     r"^Division [IVX]+\.$", r"^Introduction\.$"],
    "anchors": [
        ("work", 3635, "PROCATECHESIS", "cyril1"),
        ("skip", 6521, "Appendix to Lecture IX", None),
        ("work", 6568, "Lecture X.", "cyril1"),
        ("skip", 11415, "FIVE CATECHETICAL", None),
        ("work", 11420, "Lecture XIX.", "cyril2"),
        ("skip", 12052, "SELECT ORATIONS", None),
        ("work", 12832, "Oration I.", "orations"),
        ("skip", 27371, "SELECT LETTERS", None),
        ("work", 27895, "Ep. CXXV.", "letters"),
        ("skip", 30390, "Indexes", None),
    ],
}


_CYRIL_UNITS = [
    {"kind": "book", "re": r"^BOOK ([IVXLC][A-Za-z]{0,6})\.?$", "prefix": True},
    {"kind": "chapter", "re": r"^CHAPTER ([A-Za-z0-9]{1,6})[.,]?$"},
]

PROFILES["cyril-alexandria-commentary-john-vol1-pusey"] = {
    "short": "cyril-jn1", "style": "scan", "author": "Cyril of Alexandria",
    "author_short": "Cyril of Alexandria", "header_after_digitized": True,
    "strip_prefix": r"^Book \d{0,2}[IVXL]{0,4}\.? (?=[a-z])", "start_line": 3300, "end_re": r"^PRINTED BY THE SOCIETY",
    "works": [{"title": "Commentary on the Gospel of John", "slug": "john", "start": r"^BOOK I\.?$"}],
    "units": _CYRIL_UNITS,
}
PROFILES["cyril-alexandria-commentary-john-vol2-pusey"] = {
    "short": "cyril-jn2", "style": "scan", "author": "Cyril of Alexandria",
    "author_short": "Cyril of Alexandria", "header_after_digitized": True,
    "strip_prefix": r"^Book \d{0,2}[IVXL]{0,4}\.? (?=[a-z])", "start_line": 5400, "first_numbers": {"book": 7}, "end_re": r"^THE END\.?",
    "works": [{"title": "Commentary on the Gospel of John", "slug": "john", "start": r"^BOOK VII\.?$"}],
    "units": _CYRIL_UNITS,
}


_LUKE_UNITS = [{"kind": "sermon", "re": r"^SERMONS? ([A-Za-z]{1,9})\b.{0,40}$"}]

PROFILES["cyril-alexandria-commentary-luke-payne-smith-vol1"] = {
    "short": "cyril-lk1", "style": "scan", "author": "Cyril of Alexandria",
    "author_short": "Cyril of Alexandria", "header_after_digitized": True,
    "start_line": 690, "max_jump": 22, "first_numbers": {"sermon": 3}, "heading_fix": {"SERMON XL From": 11}, "end_re": r"^PRINCETON THEOL", "lead_label": "Sermons 1-2",
    "works": [{"title": "Commentary on the Gospel of Luke (Sermons)", "slug": "luke", "start": r"^COMMENTARY OF S\. CYRIL"}],
    "units": _LUKE_UNITS,
}
PROFILES["cyril-alexandria-commentary-luke-payne-smith-vol2"] = {
    "short": "cyril-lk2", "style": "scan", "author": "Cyril of Alexandria",
    "author_short": "Cyril of Alexandria", "header_after_digitized": True,
    "start_line": 80, "max_jump": 8, "end_re": r"^(LAUS DEO|PRINCETON THEOL)", "first_numbers": {"sermon": 81}, "lead_label": "Sermon 80 (end)",
    "works": [{"title": "Commentary on the Gospel of Luke (Sermons)", "slug": "luke", "start": r"^SERMON LXXXL?\b"}],
    "units": _LUKE_UNITS,
}


_EUS_UNITS = [
    {"kind": "book", "re": r"^(?:\(\S+\) )?BOOK ([IVXLC]+) ?$", "prefix": True},
    {"kind": "chapter", "re": r"^(?:\(\S+\) )?(?:CHAPTER|CHAPT\S{1,3}|CHAP\S{3,5}) ([A-Za-z0-9:]{1,3})(?: \(\d+\))?.{0,12}$"},
]
_EUS_SKIP = [r"^Ch\. ?\S{1,4}\.? .{0,70}\d{1,3}$", r"^\d{1,3} [A-Z][A-Z .,'\-:;]{6,60}$",
             r"^[A-Z][A-Z .,'\-:;]{6,60} \d{1,3}$"]

PROFILES["eusebius-proof-of-the-gospel-ferrar-vol1"] = {
    "short": "eus-pg1", "style": "scan", "author": "Eusebius of Caesarea",
    "author_short": "Eusebius", "start_line": 1900, "end_re": r"^BOOKS +FOR",
    "skip_lines": _EUS_SKIP,
    "works": [{"title": "The Proof of the Gospel (Demonstratio Evangelica)", "slug": "proof-of-the-gospel", "start": r"^BOOK I ?$"}],
    "units": _EUS_UNITS,
}
PROFILES["eusebius-proof-of-the-gospel-ferrar-vol2"] = {
    "short": "eus-pg2", "style": "scan", "author": "Eusebius of Caesarea",
    "author_short": "Eusebius", "start_line": 60, "end_re": r"^INDEX OF QUOTATIONS FROM", "first_numbers": {"book": 6},
    "skip_lines": _EUS_SKIP,
    "works": [{"title": "The Proof of the Gospel (Demonstratio Evangelica)", "slug": "proof-of-the-gospel", "start": r"^BOOK VI ?$"}],
    "units": _EUS_UNITS,
}


PROFILES["isaac-of-nineveh-mystic-treatises-wensinck"] = {
    "short": "isaac", "style": "scan", "author": "Isaac of Nineveh (Isaac the Syrian)",
    "author_short": "Isaac of Nineveh", "start_line": 28, "end_re": r"^REGISTER", "max_jump": 4,
    "lead_label": "Treatises 1-3",
    "first_numbers": {"treatise": 4},
    "skip_lines": [r"^\d{1,3}$", r".*\b(TREATISES|PREATEISES|PRENUTISES|PREATISES|BEHAVIOUR|EXCELL\w*)\b.*\d{1,3}$",
                   r"^\d{1,3} .*(TREATISE|ISAAC|MYSTIC).*$"],
    "works": [{"title": "Mystic Treatises", "slug": "mystic-treatises", "start": r"^SIX TREATISES ON THE BEHAVIOUR"}],
    "units": [{"kind": "treatise", "re": r"^([IVXLC]{1,7})\.?$"}],
}


def _narsai(num, title, rx):
    return {"title": "Liturgical Homily %s: %s" % (num, title), "slug": "homily-%s" % num.lower(), "start": rx}


PROFILES["narsai-liturgical-homilies-connolly"] = {
    "short": "narsai", "style": "scan", "author": "Narsai of Nisibis", "author_short": "Narsai",
    "start_line": 5100, "end_re": r"^ADDITIONAL NOTES$", "join_blank": True,
    "skip_lines": [r"^\d{1,3}$", r"^\d{1,3} \S.*$", r"^vol\. ?\w{1,4}\.?$", r"^[A-Z .,'\u2018\u2019]{6,70} \d{1,3}$"],
    "strip_inline": r"\bp\. ?\d{3}\b",
    "works": [
        _narsai("XVII", "An Exposition of the Mysteries", r"^HOMILY XVII"),
        _narsai("XXII", "On Baptism", r"^HOMILY XXII"),
        _narsai("XXI", "On the Mysteries of the Church and on Baptism", r"^HOMILY XXI \("),
        _narsai("XXXII", "On the Church and on the Priesthood", r"^HOMILY XXXII"),
    ],
    "units": [],
}

STATUS_SKIPPED = {
    "john-of-damascus-orthodox-faith": ("skipped", "Not split. The text is the Fathers of the Church (Catholic University of America) 1958 translation by F. H. Chase (running header \"SAINT JOHN OF DAMASCUS\", footnotes in that series' style), but the metadata calls it public-domain with no year. A 1958 translation is probably in copyright. Held back pending the owner's check of the rights gate."),
}

STATUS.update(STATUS_SKIPPED)
_OCR = "Google Books or archive.org OCR: doubled spaces, margin notes, page-foot notes and some garbled words remain; paragraphs that look like OCR garbage are dropped. "
STATUS.update({
    "cyril-alexandria-commentary-john-vol1-pusey": ("usable with issues", _OCR + "Books 1-6 of the Commentary on John with chapter headings (garbled numerals repaired by order). Pusey's prefaces and tables of contents left out."),
    "cyril-alexandria-commentary-john-vol2-pusey": ("usable with issues", _OCR + "Books 7-12 of the Commentary on John; Pusey's prefaces and the Greek-words index left out. Some chapter headings are unreadable, so those chapters sit under their book."),
    "cyril-alexandria-commentary-luke-payne-smith-vol1": ("usable with issues", _OCR + "Sermons 1-80 on Luke (the translation by R. Payne Smith). The source lost many sermon headings, so some units cover a run of sermons (labelled, for example, Sermons 12-32)."),
    "cyril-alexandria-commentary-luke-payne-smith-vol2": ("usable with issues", _OCR + "Sermons 81 onward; some units cover a run of sermons where headings were lost."),
    "eusebius-proof-of-the-gospel-ferrar-vol1": ("usable with issues", _OCR + "Books 1-5 of the Proof of the Gospel (Ferrar translation, 1920). Chapter headings are partly unreadable; running headers and footnote apparatus are only partly removed."),
    "eusebius-proof-of-the-gospel-ferrar-vol2": ("usable with issues", _OCR + "Books 6-10; the indexes are left out. Chapter headings are partly unreadable."),
    "isaac-of-nineveh-mystic-treatises-wensinck": ("usable with issues", _OCR + "Wensinck's translation of the Mystic Treatises. Only some of the 82 treatise numbers survive in the OCR, so units cover runs (labelled, for example, Treatises 6-10). Introduction and Register left out."),
    "narsai-liturgical-homilies-connolly": ("usable with issues", "Connolly's English translation of four Liturgical Homilies (XVII, XXII, XXI, XXXII), cited by paragraph. Connolly's introduction, notes, appendix (Syriac text) and indexes left out; some footnote lines remain."),
})


PROFILES["npnf2-01-eusebius-church-history"] = {
    "short": "npnf2-01", "style": "pdf", "author": "Eusebius of Caesarea", "author_short": "Eusebius",
    "auto_rules": False, "implicit_first_section": "auto", "skip_markers": [],
    "prefix_kinds": ("book",), "prefix_apply": ("chapter",),
    "works": [
        ("ch", "Church History", "church-history", "Chapter", "chaptitle"),
        ("mp", "Martyrs of Palestine", "martyrs-of-palestine", "Chapter", "generic"),
        ("lc", "Life of Constantine", "life-of-constantine", "Chapter", "chaptitle"),
        ("conor", "Oration of Constantine to the Assembly of the Saints", "constantine-oration", "Chapter", "chaptitle"),
        ("euor", "Oration in Praise of Constantine", "oration-praise-constantine", "Chapter", "chaptitle"),
    ],
    "author_overrides": {"conor": ("Constantine the Great", "Constantine")},
    "anchors": [
        ("work", 5985, "Book I.", "ch"),
        ("work", 17876, "Martyrs of Palestine.", "mp"),
        ("work", 18770, "Book IX.", "ch"),
        ("skip", 20546, "Supplementary Notes", None),
        ("work", 25727, "Book I.", "lc"),
        ("skip", 30968, "The Oration", None),
        ("work", 30974, "Chapter I.", "conor"),
        ("skip", 32222, "The Oration", None),
        ("work", 32229, "Prologue to the Oration.", "euor"),
        ("skip", 34273, "INDEX OF SUBJECTS", None),
    ],
}
STATUS["npnf2-01-eusebius-church-history"] = ("good", "Church History Books 1-10 by chapter and printed section, the Life of Constantine (four books by chapter), and Eusebius's Oration in Praise of Constantine. Constantine's own Oration to the Assembly of the Saints is dropped (written in Latin; recorded in data/excluded-authors.yaml). Prolegomena, notes and indexes left out. The letters and edicts of Constantine quoted inside the Life stay with it under Eusebius's name.")


PROFILES["npnf2-03-theodoret-jerome-gennadius-rufinus"] = {
    "short": "npnf2-03", "style": "pdf", "author": "Theodoret of Cyrus", "author_short": "Theodoret",
    "auto_rules": False, "implicit_first_section": "auto", "skip_markers": [],
    "prefix_kinds": ("book",), "prefix_apply": ("chapter",),
    "works": [
        ("hist", "Ecclesiastical History", "ecclesiastical-history", "Chapter", "chaptitle"),
        ("dial", "Dialogues (Eranistes)", "dialogues", "Dialogue", "dialogue"),
        ("letters", "Letters", "letters", "Letter", "romtitle"),
        ("jerome", "Lives of Illustrious Men (Jerome)", "jerome-lives", "Section", "generic"),
        ("gennadius", "Lives of Illustrious Men (Gennadius)", "gennadius-lives", "Section", "generic"),
        ("rufinus", "Writings of Rufinus", "rufinus", "Section", "generic"),
        ("jerome2", "Apology against Rufinus (Jerome)", "jerome-apology", "Book", "generic"),
        ("rufinus2", "Prefaces of Rufinus", "rufinus-prefaces", "Section", "generic"),
    ],
    "author_overrides": {"jerome": ("Jerome", "Jerome"), "jerome2": ("Jerome", "Jerome"),
                         "gennadius": ("Gennadius", "Gennadius"),
                         "rufinus": ("Rufinus", "Rufinus"), "rufinus2": ("Rufinus", "Rufinus")},
    "anchors": [
        ("work", 4668, "Book I.", "hist"),
        ("work", 12287, "Prologue.", "dial"),
        ("skip", 18389, "Letters of the Blessed", None),
        ("work", 18392, "I. To an Unknown", "letters"),
        ("skip", 24883, "Jerome and Gennadius", None),
        ("work", 25138, "Preface.", "jerome"),
        ("work", 27250, "III. Gennadius.", "gennadius"),
        ("skip", 28726, "Jerome", None),
        ("work", 29319, "Preface to the Commentary", "rufinus"),
        ("skip", 33790, "Jerome", None),
        ("work", 33793, "Book I.", "jerome2"),
        ("work", 39442, "Preface to the Translation of the Sayings", "rufinus2"),
        ("skip", 39698, "Indexes", None),
    ],
}
STATUS["npnf2-03-theodoret-jerome-gennadius-rufinus"] = ("usable with issues", "Only Theodoret is kept: the Ecclesiastical History by book and chapter, the Dialogues (Eranistes) by dialogue, and the Letters by number. Jerome, Gennadius and Rufinus are split and then dropped by the author filter (counts in data/excluded-authors.yaml). Prolegomena, the editors' tables and indexes are left out. Boundaries between the dropped Latin works are approximate; they affect only the dropped counts.")
