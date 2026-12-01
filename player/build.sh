#!/bin/sh
# Builds player.scr (needs mingw-w64: apt install gcc-mingw-w64-x86-64)
set -e
cd "$(dirname "$0")"
x86_64-w64-mingw32-windres player.rc -O coff -o player.res
x86_64-w64-mingw32-gcc -O2 -municode -mwindows -static -s player.c player.res -o player.scr \
  -lopengl32 -lglu32 -lgdi32 -lole32 -loleaut32 -luuid
