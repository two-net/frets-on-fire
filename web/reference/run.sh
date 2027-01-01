#!/bin/sh
# Regenerates tests/fixtures from the original Python 2 code.
#   PYPY=/path/to/pypy2.7 WORK=/some/scratch/dir ./run.sh
# The original writes config, logs and .pyc files next to itself, so it only ever runs on a copy.
set -e
: "${PYPY:?set PYPY to a Python 2.7 interpreter}" "${WORK:?set WORK to a scratch directory}"
HERE=$(cd "$(dirname "$0")" && pwd)
rm -rf "$WORK/orig" "$WORK/home"; mkdir -p "$WORK/orig" "$WORK/home" "$HERE/../tests/fixtures" "$HERE/../tests/fixtures-local"
cp -R "$HERE/../../src" "$HERE/../../data" "$WORK/orig/"
HOME="$WORK/home" PYTHONDONTWRITEBYTECODE=1 "$PYPY" "$HERE/record.py" "$WORK/orig" "$HERE/../tests/fixtures" "$HERE/../tests/fixtures-local"
