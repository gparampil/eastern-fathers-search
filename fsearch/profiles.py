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

EXCLUSION_REASON = "Latin West (owner decision 2026-12-11)"
# Writers left out of the corpus, with a reason where it differs from the default.
# split.py drops any passage whose author is listed here.
EXCLUDED_AUTHORS = {name: EXCLUSION_REASON for name in [
    "Tertullian", "Cyprian", "Jerome", "Novatian", "Lactantius", "Rufinus",
    "Minucius Felix", "Commodian", "Arnobius", "Gennadius",
]}
# Further Latin writers found in the volumes (added by the splitter run, for the owner to confirm).
EXCLUDED_AUTHORS.update({
    "Anonymous Latin (Scillitan Martyrs)": EXCLUSION_REASON + ": Latin martyr acts from Carthage (ANF 9)",
    "Venantius Fortunatus": EXCLUSION_REASON + ": Latin poet, Poem on Easter (ANF 7)",
    "Victorinus of Pettau": EXCLUSION_REASON + ": Latin commentator, Creation of the World and Commentary on the Apocalypse (ANF 7)",
    "Pontius the Deacon": EXCLUSION_REASON + ": Life and Passion of Cyprian, written in Latin (ANF 5)",
    "Anonymous Latin appendix (Cyprianic controversy)": EXCLUSION_REASON + ": Roman and Carthaginian council records, an anonymous treatise against Novatian and an anonymous treatise on re-baptism, all Latin (ANF 5 appendix)",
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
    "cyril-alexandria-commentary-john-vol1-pusey": ("good", "Text from the tertullian.org transcription (public domain). Books 1-6 of the Commentary on John (John 1-8), with chapter headings; prefaces, notes and tables of contents left out."),
    "cyril-alexandria-commentary-john-vol2-pusey": ("good", "Text from the tertullian.org transcription (public domain). The rest of Book 6 and Books 7-12 of the Commentary on John (John 9-21), including Book 6, Chapter 1; prefaces, notes and indexes left out."),
    "cyril-alexandria-commentary-luke-payne-smith-vol1": ("usable with issues", "Sermons 1-65 from the tertullian.org transcription (public domain); the source has no separate headings for some sermons (13-20, 24, 26, 28, 30-32) and marks gaps in the manuscript, whose asterisks are removed. Sermons 66-80 are from the Google Books or archive.org scan, cleaned by hand; a few words may still be misread."),
    "cyril-alexandria-commentary-luke-payne-smith-vol2": ("usable with issues", "Sermons 81 onward, from the scan, cleaned by hand; footnotes and margin notes removed. A few words may still be misread, and some units cover a run of sermons where headings were lost."),
    "eusebius-proof-of-the-gospel-ferrar-vol1": ("good", "Text from the tertullian.org transcription (public domain). Books 1-5 of the Proof of the Gospel (Ferrar translation, 1920); introduction, notes and indexes left out."),
    "eusebius-proof-of-the-gospel-ferrar-vol2": ("good", "Text from the tertullian.org transcription (public domain). Books 6-10 of the Proof of the Gospel; notes and indexes left out."),
    "isaac-of-nineveh-mystic-treatises-wensinck": ("usable with issues", _OCR + "Wensinck's translation of the Mystic Treatises. Only some of the 82 treatise numbers survive in the OCR, so units cover runs (labelled, for example, Treatises 6-10). Introduction and Register left out."),
    "narsai-liturgical-homilies-connolly": ("usable with issues", "Connolly's English translation of four Liturgical Homilies (XVII, XXII, XXI, XXXII), cited by paragraph. Connolly's introduction, notes, appendix (Syriac text) and indexes left out; scan cleaned by hand."),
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


_ANF_TITLE = (r"^(The (First |Second |Third )?(Epistle|Martyrdom|Letter|Shepherd|Apology|Passion|Acts|Book|Treatise|"
              r"Didache|Teaching|Constitutions|Oration|Address|Banquet|Dialogue|Discourse|Divine|Writings|Fragments|"
              r"Encyclical|Recognitions|Homilies|Pastor|Vision|Testament|Instructions|Octavius|Life|Symposium)\b.*"
              r"|Fragments .*|Justin.s .*|Dialogue of .*|Against Heresies: Book [IVX]+|The Writings .*"
              r"|Justin on .*|Ante-Nicene .*|On the .*|Of the .*|Concerning .*|A Treatise .*|Oration .*|Address .*|Exhortation .*"
              r"|Treatise .*|Clement.s .*|Origen.s .*|Commentary .*)$")


def _anf(short, start, authors, starters=(), **extra):
    prof = {
        "short": short, "style": "pdf", "author": authors[0][1], "author_short": authors[0][2],
        "author_ranges": authors, "auto_rules": False, "implicit_first_section": "auto",
        "skip_markers": [r"^Introductory Notes?\b", r"^Elucidations?\.?$", r"^Introductory Notice\b"],
        "resume_on_unit": True, "start_line": start, "works": [], "anchors": [],
        "dynamic_works": {"title_re": _ANF_TITLE, "mode": "chaptitle", "keep_preamble": r"^Against Heresies",
                          "starters": starters},
        "end_re": [r"^Indexes?$"],
    }
    prof.update(extra)
    return prof


PROFILES["anf-01-apostolic-fathers-justin-irenaeus"] = _anf(
    "anf-01", 2630,
    [(0, "Clement of Rome", "Clement of Rome"), (3916, "Mathetes (Epistle to Diognetus)", "Mathetes"),
     (4331, "Polycarp of Smyrna", "Polycarp"), (5057, "Ignatius of Antioch", "Ignatius"),
     (9637, "Barnabas", "Barnabas"), (10543, "Papias of Hierapolis", "Papias"),
     (10774, "Justin Martyr", "Justin Martyr"), (21300, "Irenaeus of Lyons", "Irenaeus")],
    starters=[r"^Fragments of Papias$", r"^The Epistle of Ignatius to St\. John the Apostle$",
              r"^The Epistle of Ignatius to the Virgin Mary$", r"^Fragments from the Lost Writings of Irenæus$"])
S=None

PROFILES["anf-02-second-century-fathers"] = {
    "short": "anf-02", "style": "pdf", "author": "Clement of Alexandria", "author_short": "Clement of Alexandria",
    "auto_rules": False, "implicit_first_section": "auto", "start_line": 1179,
    "skip_markers": [r"^Elucidations?\.?$"], "resume_on_unit": True,
    "works": [
        ("herm", "The Pastor of Hermas", "pastor-of-hermas", "Section", "generic"),
        ("tat", "Address to the Greeks", "address-to-the-greeks", "Section", "generic"),
        ("theo", "To Autolycus", "to-autolycus", "Section", "generic"),
        ("ath", "A Plea for the Christians", "plea-for-the-christians", "Section", "generic"),
        ("res", "On the Resurrection of the Dead", "resurrection-of-the-dead", "Section", "generic"),
        ("exh", "Exhortation to the Heathen", "exhortation-to-the-heathen", "Section", "generic"),
        ("ped", "The Instructor", "the-instructor", "Section", "generic"),
        ("str", "The Stromata", "the-stromata", "Section", "generic"),
        ("rich", "Who is the Rich Man that shall be Saved?", "rich-man", "Section", "generic"),
    ],
    "author_overrides": {
        "herm": ("Hermas", "Hermas"), "tat": ("Tatian", "Tatian"), "theo": ("Theophilus of Antioch", "Theophilus"),
        "ath": ("Athenagoras", "Athenagoras"), "res": ("Athenagoras", "Athenagoras")},
    "anchors": [
        ("work", 1450, "Book First", "herm"),
        ("skip", 4239, "Elucidations.", None),
        ("work", 4499, "Address of Tatian", "tat"),
        ("skip", 5637, "Fragments.", None),
        ("work", 5796, "Book I.", "theo"),
        ("skip", 8177, "Introductory Note", None),
        ("work", 8308, "A Plea For the Christians", "ath"),
        ("work", 9656, "The Treatise of Athenagoras", "res"),
        ("skip", 10616, "Clement of Alexandria", None),
        ("work", 10887, "Exhortation to the Heathen", "exh"),
        ("work", 13424, "Book I", "ped"),
        ("work", 19425, "Book I", "str"),
        ("skip", 37587, "Fragments of Clemens", None),
        ("work", 38588, "Who is the Rich Man", "rich"),
        ("skip", 39491, "Elucidations", None),
    ],
}
STATUS["anf-02-second-century-fathers"] = ("usable with issues", "Hermas, Tatian, Theophilus, Athenagoras (Plea and Resurrection) and Clement of Alexandria (Exhortation, Instructor, Stromata, Rich Man). In this scan the chapter headings survive only as running page footers, so most works cite by paragraph within the book, not by chapter; the Instructor and Stromata cite Book and paragraph. Introductory notes, elucidations, fragments and indexes are left out.")
STATUS["anf-01-apostolic-fathers-justin-irenaeus"] = ("good", "Clement of Rome, Mathetes, Polycarp, Ignatius (long recension and spurious epistles), Barnabas, Papias, Justin Martyr and Irenaeus, cited by chapter. Works were found by title line, so a few prefaces are missing and the Ignatian letters appear in the volume's order (shorter, longer and Syriac forms, labelled version 2 where repeated). The Smyrna Encyclical on Polycarp's martyrdom sits under Polycarp, the letter of Maria the Proselyte under Ignatius, and the short Papias and Irenaeus fragments are cited by paragraph. Irenaeus is Greek but survives mostly in Latin; kept, flagged for the owner. Introductory notes, elucidations and indexes are left out.")


PROFILES["anf-04-third-century-fathers-origen"] = {
    "short": "anf-04", "style": "pdf", "author": "Origen", "author_short": "Origen",
    "auto_rules": False, "implicit_first_section": "auto", "start_line": 2512,
    "skip_markers": [r"^Preface of Rufinus", r"^Prologue of Rufinus", r"^Elucidations?\.?$"], "resume_on_unit": True,
    "prefix_kinds": ("book",), "prefix_apply": ("chapter",),
    "works": [
        ("tert", "Tertullian, Part Fourth", "tertullian", "Chapter", "chaptitle"),
        ("mf", "Octavius", "octavius", "Section", "generic"),
        ("com", "Instructions of Commodianus", "commodianus", "Section", "generic"),
        ("dp", "De Principiis", "de-principiis", "Chapter", "chaptitle"),
        ("af", "Letter of Africanus to Origen", "africanus-to-origen", "Section", "generic"),
        ("oaf", "Letter to Africanus", "letter-to-africanus", "Section", "generic"),
        ("ogr", "Letter to Gregory", "letter-to-gregory", "Section", "generic"),
        ("cel", "Against Celsus", "against-celsus", "Chapter", "generic"),
    ],
    "author_overrides": {"tert": ("Tertullian", "Tertullian"), "mf": ("Minucius Felix", "Minucius Felix"),
                         "com": ("Commodian", "Commodian"), "af": ("Julius Africanus", "Africanus")},
    "anchors": [
        ("work", 2521, "On the Pallium", "tert"),
        ("skip", 13934, "Minucius Felix.", None),
        ("work", 14048, "The Octavius of Minucius Felix", "mf"),
        ("skip", 15814, "Commodianus.", None),
        ("work", 15823, "Instructions of Commodianus", "com"),
        ("skip", 17232, "Origen.", None),
        ("work", 18001, "Preface.", "dp"),
        ("work", 27306, "A Letter to Origen from Africanus", "af"),
        ("work", 27352, "A Letter from Origen to Africanus", "oaf"),
        ("work", 27812, "A Letter from Origen to Gregory", "ogr"),
        ("skip", 27896, "Elucidation.", None),
        ("work", 27912, "Book I.", "cel"),
        ("skip", 47327, "Indexes", None),
    ],
}
STATUS["anf-04-third-century-fathers-origen"] = ("usable with issues", "Only Origen and Julius Africanus are kept (De Principiis, which survives chiefly in Rufinus's Latin and is kept as Origen's Greek author work, the letters to and from Africanus and Gregory, and Against Celsus). Tertullian, Minucius Felix and Commodian are split and dropped by the author filter. The Rufinus preface, notes, elucidations and indexes are left out. The Greek fragments in De Principiis (Jerome's translations) stay under Origen. The dropped Tertullian count is approximate (editor's elucidations break the run).")


PROFILES["anf-05-hippolytus-cyprian-caius-novatian"] = {
    "short": "anf-05", "style": "pdf", "author": "Hippolytus of Rome", "author_short": "Hippolytus",
    "auto_rules": False, "implicit_first_section": "auto", "start_line": 2437,
    "skip_markers": [r"^Elucidations?\.?$"], "resume_on_unit": True,
    "prefix_kinds": ("book",), "prefix_apply": ("chapter",),
    "works": [
        ("ref", "Refutation of All Heresies", "refutation-of-all-heresies", "Chapter", "chaptitle"),
        ("ext", "Extant Works and Fragments", "extant-works", "Section", "generic"),
        ("app", "Appendix to the Works of Hippolytus", "appendix-works", "Section", "generic"),
        ("pon", "Life and Passion of Cyprian", "life-of-cyprian", "Section", "generic"),
        ("cyp", "Epistles and Treatises of Cyprian", "cyprian", "Section", "generic"),
        ("cai", "Fragments of Caius", "caius-fragments", "Section", "generic"),
        ("nov", "Works of Novatian", "novatian", "Section", "generic"),
        ("anon", "Appendix: councils and anonymous treatises", "cyprianic-appendix", "Section", "generic"),
    ],
    "author_overrides": {
        "pon": ("Pontius the Deacon", "Pontius"), "cyp": ("Cyprian", "Cyprian"), "cai": ("Caius of Rome", "Caius"),
        "nov": ("Novatian", "Novatian"),
        "anon": ("Anonymous Latin appendix (Cyprianic controversy)", "Anonymous (Latin)")},
    "anchors": [
        ("work", 2440, "Book I.", "ref"),
        ("skip", 12004, "Elucidations.", None),
        ("work", 12450, "Part I.", "ext"),
        ("work", 17778, "Appendix to the Works", "app"),
        ("skip", 19054, "Elucidations.", None),
        ("work", 19301, "The Life and Passion", "pon"),
        ("work", 19814, "The Epistles of Cyprian", "cyp"),
        ("skip", 41384, "Caius.", None),
        ("work", 41472, "Fragments of Caius", "cai"),
        ("skip", 41658, "Elucidations.", None),
        ("work", 41776, "Novatian composed many works", "nov"),
        ("work", 44436, "Appendix.", "anon"),
        ("skip", 45731, "Indexes", None),
    ],
}
STATUS["anf-05-hippolytus-cyprian-caius-novatian"] = ("usable with issues", "Hippolytus (Refutation of All Heresies by book and chapter, the extant exegetical and dogmatic works, and the appendix of works attributed to him) and the Caius fragments, including the Muratorian canon text, are kept. Cyprian, Novatian, Pontius' Life of Cyprian and the anonymous Latin appendix are split and dropped. The editors' notes and elucidations are left out. The appendix to Hippolytus holds writings only attributed to him; kept under his name for the owner to review.")


PROFILES["anf-06-gregory-thaumaturgus-dionysius-africanus-methodius"] = {
    "short": "anf-06", "style": "pdf", "author": "Gregory Thaumaturgus", "author_short": "Gregory Thaumaturgus",
    "auto_rules": False, "implicit_first_section": "auto", "start_line": 2344,
    "skip_markers": [], "prefix_kinds": ("book",), "prefix_apply": ("chapter",),
    "works": [('decl', 'Declaration of Faith', 'declaration-of-faith', 'Section', 'generic'), ('meta', 'Metaphrase of Ecclesiastes', 'metaphrase-of-ecclesiastes', 'Section', 'generic'), ('canon', 'Canonical Epistle', 'canonical-epistle', 'Section', 'generic'), ('pan', 'Oration and Panegyric to Origen', 'oration-and-panegyric-to-origen', 'Section', 'generic'), ('sect', 'Sectional Confession of Faith', 'sectional-confession-of-faith', 'Section', 'generic'), ('trin', 'On the Trinity', 'on-the-trinity', 'Section', 'generic'), ('twelve', 'Twelve Topics on the Faith', 'twelve-topics-on-the-faith', 'Section', 'generic'), ('soul', 'On the Soul', 'on-the-soul', 'Section', 'generic'), ('hom', 'Four Homilies', 'four-homilies', 'Section', 'generic'), ('saints', 'On All the Saints', 'on-all-the-saints', 'Section', 'generic'), ('matt', 'On the Gospel According to Matthew', 'on-the-gospel-according-to-matthew', 'Section', 'generic'), ('dion', 'Writings of Dionysius of Alexandria', 'writings-of-dionysius-of-alexandria', 'Section', 'generic'), ('dion2', 'Exegetical Fragments of Dionysius', 'exegetical-fragments-of-dionysius', 'Section', 'generic'), ('afr', 'Writings of Julius Africanus', 'writings-of-julius-africanus', 'Section', 'generic'), ('ana', 'Anatolius and Minor Writers', 'anatolius-and-minor-writers', 'Section', 'generic'), ('arch', 'Acts of the Disputation with Manes (Archelaus)', 'acts-of-the-disputation-with-manes-archelaus', 'Section', 'generic'), ('alex', 'Alexander of Lycopolis, Against the Manichaeans', 'alexander-of-lycopolis-against-the-manichaeans', 'Section', 'generic'), ('peter', 'Peter of Alexandria', 'peter-of-alexandria', 'Section', 'generic'), ('alexa', 'Alexander of Alexandria', 'alexander-of-alexandria', 'Section', 'generic'), ('meth', 'Banquet of the Ten Virgins', 'methodius-banquet-of-the-ten-virgins', 'Section', 'generic'), ('free', 'Concerning Free-Will', 'methodius-concerning-free-will', 'Section', 'generic'), ('res2', 'Second Discourse on the Resurrection', 'methodius-resurrection', 'Section', 'generic'), ('oraSA', 'Oration Concerning Simeon and Anna', 'methodius-simeon-anna', 'Section', 'generic'), ('frag', 'Fragments', 'methodius-fragments', 'Section', 'generic'), ('frag2', 'Fragments on the Cross and Passion', 'methodius-cross-fragments', 'Section', 'generic'), ('arn', 'Seven Books Against the Heathen', 'seven-books-against-the-heathen', 'Section', 'generic')],
    "author_overrides": {'decl': ('Gregory Thaumaturgus', 'Gregory Thaumaturgus'), 'meta': ('Gregory Thaumaturgus', 'Gregory Thaumaturgus'), 'canon': ('Gregory Thaumaturgus', 'Gregory Thaumaturgus'), 'pan': ('Gregory Thaumaturgus', 'Gregory Thaumaturgus'), 'sect': ('Gregory Thaumaturgus', 'Gregory Thaumaturgus'), 'trin': ('Gregory Thaumaturgus', 'Gregory Thaumaturgus'), 'twelve': ('Gregory Thaumaturgus', 'Gregory Thaumaturgus'), 'soul': ('Gregory Thaumaturgus', 'Gregory Thaumaturgus'), 'hom': ('Gregory Thaumaturgus', 'Gregory Thaumaturgus'), 'saints': ('Gregory Thaumaturgus', 'Gregory Thaumaturgus'), 'matt': ('Gregory Thaumaturgus', 'Gregory Thaumaturgus'), 'dion': ('Dionysius of Alexandria', 'Dionysius of Alexandria'), 'dion2': ('Dionysius of Alexandria', 'Dionysius of Alexandria'), 'afr': ('Julius Africanus', 'Africanus'), 'ana': ('Anatolius and minor writers', 'Anatolius and others'), 'arch': ('Archelaus', 'Archelaus'), 'alex': ('Alexander of Lycopolis', 'Alexander of Lycopolis'), 'peter': ('Peter of Alexandria', 'Peter of Alexandria'), 'alexa': ('Alexander of Alexandria', 'Alexander of Alexandria'), 'meth': ('Methodius of Olympus', 'Methodius'), 'free': ('Methodius of Olympus', 'Methodius'), 'frag': ('Methodius of Olympus', 'Methodius'), 'frag2': ('Methodius of Olympus', 'Methodius'), 'res2': ('Methodius of Olympus', 'Methodius'), 'oraSA': ('Methodius of Olympus', 'Methodius'), 'arn': ('Arnobius', 'Arnobius')},
    "anchors": [('work', 2565, 'A Declaration of Faith', 'decl'), ('skip', 2593, 'Elucidation.', None), ('work', 2622, 'A Metaphrase', 'meta'), ('work', 3218, 'Canonical Epistle', 'canon'), ('skip', 3392, 'Elucidations.', None), ('work', 3424, 'The Oration and Panegyric', 'pan'), ('skip', 4633, 'Elucidations.', None), ('work', 4673, 'A Sectional Confession', 'sect'), ('skip', 5186, 'Elucidations.', None), ('work', 5212, 'On the Trinity', 'trin'), ('skip', 5297, 'Elucidation.', None), ('work', 5313, 'Twelve Topics', 'twelve'), ('skip', 5552, 'Elucidations.', None), ('work', 5579, 'On the Subject of the Soul', 'soul'), ('skip', 5776, 'Elucidations.', None), ('work', 5805, 'Four Homilies', 'hom'), ('skip', 6696, 'Elucidations.', None), ('work', 6709, 'On All the Saints', 'saints'), ('skip', 6790, 'Elucidations.', None), ('work', 6810, 'On the Gospel According to Matthew', 'matt'), ('skip', 6833, 'Dionysius.', None), ('work', 7001, 'I.—From the Two Books', 'dion'), ('skip', 8868, 'Elucidations.', None), ('work', 8884, 'Exegetical Fragments', 'dion2'), ('skip', 9566, 'Julius Africanus.', None), ('work', 9649, 'I.', 'afr'), ('skip', 10666, 'Elucidations.', None), ('skip', 10714, 'Anatolius and Minor', None), ('work', 10747, 'Anatolius of Alexandria.', 'ana'), ('skip', 12434, 'Elucidations.', None), ('skip', 12465, 'Introductory Notice', None), ('work', 12591, '1. The true Thesaurus', 'arch'), ('skip', 16250, 'Elucidations.', None), ('skip', 16327, 'Alexander.', None), ('work', 16405, 'Chapter I.', 'alex'), ('skip', 17289, 'Peter.', None), ('work', 17404, 'Were all the limbs', 'peter'), ('skip', 19049, 'Elucidations.', None), ('skip', 19177, 'Alexander.', None), ('work', 19266, 'I.—To Alexander', 'alexa'), ('skip', 20124, 'Elucidations.', None), ('skip', 20193, 'Methodius.', None), ('work', 20265, 'Persons of the Dialogue', 'meth'), ('skip', 23546, 'Elucidations.', None), ('work', 23593, 'Concerning Free-Will', 'free'), ('work', 24461, 'The Second Discourse on the Resurrection', 'res2'), ('work', 25033, 'Fragments.', 'frag'), ('work', 25327, 'Oration Concerning Simeon and Anna', 'oraSA'), ('skip', 26276, 'Elucidations.', None), ('work', 26292, 'Three Fragments', 'frag2'), ('skip', 26573, 'Arnobius.', None), ('work', 26915, 'The Seven Books of Arnobius', 'arn'), ('skip', 35637, 'Indexes', None)],
}
STATUS["anf-06-gregory-thaumaturgus-dionysius-africanus-methodius"] = ("usable with issues", "Gregory Thaumaturgus, Dionysius of Alexandria, Julius Africanus, Anatolius and the minor writers, Archelaus, Alexander of Lycopolis, Peter and Alexander of Alexandria, and Methodius are kept; Arnobius (Latin) is split and dropped. Works are cited by paragraph, with book or discourse numbers where the scan prints them. Editors' elucidations and the introductory notices that open each author are cut; the translators' short biographical notices inside the Anatolius block (Anatolius, Theognostus, Pamphilus, Malchion and others) are not stripped. The Anatolius block lumps several minor writers under one label. The Archelaus Acts survive chiefly in Latin; kept as a Greek or Syriac-origin work, flagged for the owner.")


PROFILES["anf-07-apostolic-constitutions-didache"] = {
    "short": "anf-07", "style": "pdf", "author": "Anonymous (Apostolic Constitutions)", "author_short": "Anonymous",
    "auto_rules": False, "implicit_first_section": "auto", "start_line": 1339,
    "skip_markers": [], 
    "works": [('lac', 'Lactantius (Divine Institutes, treatises, poems)', 'lactantius-divine-institutes-treatises-poems', 'Section', 'generic'), ('ven', 'Poem on Easter (Venantius Fortunatus)', 'poem-on-easter-venantius-fortunatus', 'Section', 'generic'), ('ast', 'Extant Writings of Asterius Urbanus', 'extant-writings-of-asterius-urbanus', 'Section', 'generic'), ('vic', 'Victorinus of Pettau (Creation, Commentary on the Apocalypse)', 'victorinus-of-pettau-creation-commentary-on-the-ap', 'Section', 'generic'), ('did', 'Teaching of the Twelve Apostles (Didache)', 'teaching-of-the-twelve-apostles-didache', 'Chapter', 'chaptitle'), ('ac', 'Constitutions of the Holy Apostles', 'constitutions-of-the-holy-apostles', 'Section', 'generic'), ('clem2', 'Second Epistle of Clement (An Ancient Homily)', 'second-epistle-of-clement-an-ancient-homily', 'Section', 'generic'), ('lit', 'Early Liturgies (Clementine liturgy)', 'early-liturgies-clementine-liturgy', 'Section', 'generic')],
    "author_overrides": {'lac': ('Lactantius', 'Lactantius'), 'ven': ('Venantius Fortunatus', 'Venantius'), 'ast': ('Asterius Urbanus', 'Asterius Urbanus'), 'vic': ('Victorinus of Pettau', 'Victorinus'), 'did': ('Anonymous (Didache)', 'Didache'), 'ac': ('Anonymous (Apostolic Constitutions)', 'Apostolic Constitutions'), 'clem2': ('Clement of Rome', 'Clement of Rome'), 'lit': ('Anonymous (Early Liturgies)', 'Early Liturgies')},
    "anchors": [('work', 1339, 'Lactantius.', 'lac'), ('skip', 23300, 'General Note.', None), ('work', 23316, 'Venantius', 'ven'), ('work', 23454, 'i. the exordium.', 'ast'), ('skip', 23597, 'The reader will do well', None), ('skip', 23606, 'Elucidation.', None), ('work', 23633, 'VICTORINUS', 'vic'), ('skip', 24958, 'GENERAL NOTES BY THE AMERICAN EDITOR', None), ('skip', 25072, 'Dionysius.', None), ('work', 25643, 'Chapter I.', 'did'), ('skip', 25947, 'Elucidations.', None), ('skip', 25994, 'Introductory Notice', None), ('work', 26167, 'Book I.', 'ac'), ('skip', 33270, 'Elucidations.', None), ('skip', 33375, 'AN ANCIENT HOMILY', None), ('work', 33586, 'The Homily.', 'clem2'), ('skip', 33924, 'The Nicene Creed.', None), ('skip', 33968, 'Early Liturgies.', None), ('work', 34177, 'Apostolical Constitutions.', 'lit'), ('skip', 36902, 'Indexes', None)],
}
STATUS["anf-07-apostolic-constitutions-didache"] = ("usable with issues", "Kept: the Didache, the Constitutions of the Holy Apostles (eight books), the Second Epistle of Clement, the early liturgies and the Asterius Urbanus fragments. Lactantius, Venantius Fortunatus and Victorinus of Pettau are split and dropped as Latin West writers. The Dionysius of Rome section is left out because its single Greek fragment is buried in editorial matter (the editor also prints the Latin Athanasian Creed there); the owner may want that fragment added by hand. Introductory notices of the Didache and the liturgies are left out, Second Clement and Asterius start after their editors' notes.")


PROFILES["anf-09-origen-commentaries-and-recent-discoveries"] = {
    "short": "anf-09", "style": "pdf", "author": "Origen", "author_short": "Origen",
    "auto_rules": False, "implicit_first_section": "auto", "start_line": 2596,
    "skip_markers": [], "unit_alias": {r"^Fragments of the Fourth Book": ("book", 4, "Book 4")}, "footer_units": r"^Book [IVXL]+\.?$", 
    "works": [('tat', 'Diatessaron', 'diatessaron', 'Section', 'section'), ('c1', 'First Epistle of Clement (complete text)', 'clement-first-epistle', 'Chapter', 'chaptitle'), ('c2', 'Second Epistle of Clement', 'clement-second-epistle', 'Chapter', 'chaptitle'), ('ar1', 'Apology of Aristides (first version)', 'apology-of-aristides-first-version', 'Section', 'generic'), ('ar2', 'Apology of Aristides (second version)', 'apology-of-aristides-second-version', 'Section', 'generic'), ('scil', 'Passion of the Scillitan Martyrs', 'passion-of-the-scillitan-martyrs', 'Section', 'generic'), ('john', 'Commentary on the Gospel of John', 'commentary-on-the-gospel-of-john', 'Chapter', 'generic'), ('matt', 'Commentary on the Gospel of Matthew', 'commentary-on-the-gospel-of-matthew', 'Chapter', 'generic')],
    "author_overrides": {'ar1': ('Aristides of Athens', 'Aristides'), 'ar2': ('Aristides of Athens', 'Aristides'), 'scil': ('Anonymous Latin (Scillitan Martyrs)', 'Scillitan Martyrs'), 'john': ('Origen', 'Origen'), 'matt': ('Origen', 'Origen'), 'c1': ('Clement of Rome', 'Clement of Rome'), 'c2': ('Clement of Rome', 'Clement of Rome'), 'tat': ('Tatian', 'Tatian')},
    "anchors": [('work', 2602, 'The Text of the Diatessaron', 'tat'), ('skip', 8193, 'Subscriptions.', None), ('skip', 12139, 'Introductory Notice to 1st Clement.', None), ('work', 12238, 'Chapter I.', 'c1'), ('skip', 13510, 'Introductory Notice.', None), ('work', 13549, 'The Second Epistle', 'c2'), ('skip', 13926, 'The Apology', None), ('work', 14135, 'I.  I, O King in the providence', 'ar1'), ('work', 14472, 'The Apology of Aristides', 'ar2'), ('skip', 14989, 'The Apology of Aristides the Philosopher is finished.', None), ('work', 14995, 'The Passion of the Scillitan', 'scil'), ('skip', 15094, 'Origen', None), ('work', 15456, 'Book I.', 'john'), ('skip', 22685, 'Origen', None), ('work', 22794, 'Book X.', 'matt'), ('skip', 29200, 'Indexes', None)],
}
STATUS["anf-09-origen-commentaries-and-recent-discoveries"] = ("usable with issues", "Kept: Origen's Commentary on John and on Matthew (the books translated in this volume), the complete Greek text of First Clement and Second Clement (a fuller copy than the one in anf-01) and the Apology of Aristides in its two printed versions (labelled first and second; the volume prints the Syriac and Greek forms). Tatian's Diatessaron (Syriac harmony, with verse numbers left in the text) is kept. Left out as anonymous apocrypha, not writings by named Eastern fathers: the Gospel of Peter, the apocalypses of Peter, Paul, the Virgin and Sedrach, the Testament of Abraham, the Acts of Xanthippe and Polyxena, and the Narrative of Zosimus. The Passion of the Scillitan Martyrs is Latin and is split and dropped. Matthew starts at Book X; the volume's earlier Matthew material is an introduction.")


# Volumes shown on the site: every volume with a profile, so every file in data/passages (all 28). The vectors, the
# chunk numbers and the shards cover all of them, so there is no staging: a volume that is not live would
# renumber every chunk after it. John of Damascus has no profile and no file (rights under review), so it is
# not live. The manifest's live flags come from here (fsearch.rights.write_manifest).
LIVE = frozenset(PROFILES)
