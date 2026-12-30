#!/bin/sh
# Builds the portable half of the firmware on this computer, tests it, then runs it against the real server.
# Needs a C++17 compiler and Node. No ESP-IDF.
set -e
cd "$(dirname "$0")"
out="${OUT:-build}"
mkdir -p "$out"
${CXX:-g++} -std=c++17 -Wall -Wextra -Wshadow -O1 -g -fsanitize=address,undefined -fno-sanitize-recover \
  -I. -I../components/core/include test.cpp ../components/core/src/*.cpp -o "$out/core-test"
"$out/core-test"
node --disable-warning=ExperimentalWarning e2e.js "$out/core-test"
