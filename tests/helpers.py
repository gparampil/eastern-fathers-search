import atexit
import os
import shutil
import tempfile

_DIRS = []
atexit.register(lambda: [shutil.rmtree(d, ignore_errors=True) for d in _DIRS])


def make_source(files):
    """files: {slug: (meta_text or None, txt_text or None)} -> temp dir path."""
    d = tempfile.mkdtemp(prefix="fs-test-")
    _DIRS.append(d)
    for slug, (meta, txt) in files.items():
        if meta is not None:
            with open(os.path.join(d, slug + ".meta.yaml"), "w", encoding="utf-8") as fh:
                fh.write(meta)
        if txt is not None:
            with open(os.path.join(d, slug + ".txt"), "w", encoding="utf-8") as fh:
                fh.write(txt)
    return d
