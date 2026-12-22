#!/bin/sh
# Builds LANDrop's Bluetooth and owner helpers for Macs, both kinds, into native/bin. Run by `npm run build:bluetooth`.
set -e
cd "$(dirname "$0")"
mkdir -p ../bin
for arch in arm64 x86_64; do
  swiftc -O -target "$arch-apple-macos12" main.swift -o "../bin/landrop-bluetooth-$arch" \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker Info.plist
done
lipo -create ../bin/landrop-bluetooth-arm64 ../bin/landrop-bluetooth-x86_64 -output ../bin/landrop-bluetooth
rm ../bin/landrop-bluetooth-arm64 ../bin/landrop-bluetooth-x86_64
codesign --force --sign - ../bin/landrop-bluetooth
# Touch ID or the password before clearing everything (owner.swift).
for arch in arm64 x86_64; do
  swiftc -O -target "$arch-apple-macos12" owner.swift -o "../bin/landrop-owner-$arch" \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker owner-Info.plist
done
lipo -create ../bin/landrop-owner-arm64 ../bin/landrop-owner-x86_64 -output ../bin/landrop-owner
rm ../bin/landrop-owner-arm64 ../bin/landrop-owner-x86_64
codesign --force --sign - ../bin/landrop-owner
# The Wi-Fi name module LANDrop loads itself (Node-API, so it works with any Electron).
NODE_INCLUDE="$(dirname "$(dirname "$(command -v node)")")/include/node"
clang -O2 -fobjc-arc -bundle -undefined dynamic_lookup -arch arm64 -arch x86_64 -mmacosx-version-min=12.0 \
  -I"$NODE_INCLUDE" -DNODE_GYP_MODULE_NAME=landrop_wifi wifi/wifi.m \
  -framework Foundation -framework CoreLocation -framework CoreWLAN -o ../bin/landrop-wifi.node
codesign --force --sign - ../bin/landrop-wifi.node
