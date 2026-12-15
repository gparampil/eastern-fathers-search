"""One entry point, in two halves.

  python run_all.py build --source DIR   needs the source corpus (not in this repo):
                                         rights gate, split, keyword tags, index, topic pages
  python run_all.py verify               needs only this repo: rebuild the site data (shards, topic pages) from the
                                         committed passages and topic tags, then run tests and the pilot evals
                                         (this is what CI runs; it needs nothing from data-private)
"""
import argparse
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
PY = sys.executable


def run(*args):
    print("\n$ python " + " ".join(args), flush=True)
    code = subprocess.call([PY] + list(args), cwd=ROOT)
    if code:
        sys.exit(code)


def offline_site():
    run("-m", "fsearch.index")              # site/data/site.json, site/data/p/*.json, functions/_lib/corpus.json
    run("-m", "fsearch.index", "--eval")    # build/eval: the pilot volumes' word index for evals/run.py
    run("-m", "fsearch.build_pages")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build")
    b.add_argument("--source", required=True, help="directory with *.txt and *.meta.yaml")
    sub.add_parser("verify")
    args = ap.parse_args()
    if args.cmd == "build":
        run("-m", "fsearch.rights", "--source", args.source, "--mode", "public")
        run("-m", "fsearch.split", "--source", args.source)
        run("-m", "fsearch.tag", "keyword")
        run("-m", "fsearch.tag", "validate", "--tags", os.path.join("data", "tags", "keyword.jsonl"))
        offline_site()
    else:
        offline_site()
        run("-m", "unittest")
        run("evals/run.py", "--check")
    print("\nok")


if __name__ == "__main__":
    main()
