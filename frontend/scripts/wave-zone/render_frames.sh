#!/bin/bash
# Renders frames 20..212 of cache256 at 1536 (CUDA), resuming after a crash.
B="C:/Program Files/Blender Foundation/Blender 5.2/blender.exe"
OUT=${OUT:-H:/ai_work/reef-splash/hi1536}
LAST=212
mkdir -p $OUT
for try in $(seq 1 60); do
  first=20
  while [ -f "$OUT/f_$(printf %04d $first).png" ] && [ $first -le $LAST ]; do first=$((first+1)); done
  [ $first -gt $LAST ] && { echo ALLDONE; exit 0; }
  echo "start $first $(date +%T)"
  REEF_CUT=1.2 REEF_BACKEND=CUDA "$B" --background --factory-startup --python H:/ai_work/reef-splash/reef_splash.py -- render H:/ai_work/reef-splash/cache256 256 225 $OUT 1536 64 $first $LAST 2>&1 | grep -E "Saved|Error" | while read l; do echo "$(date +%T) $l"; done
done
