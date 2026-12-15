#!/bin/sh
# Builds LANDrop's Bluetooth helper for Macs, both kinds, into native/bin. Run by `npm run build:bluetooth`.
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
# The Wi-Fi helper (wifi/): the Wi-Fi's name, asking for the Location access macOS wants for it.
for arch in arm64 x86_64; do
  swiftc -O -target "$arch-apple-macos12" wifi/main.swift -o "../bin/landrop-wifi-$arch" \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker wifi/Info.plist
done
lipo -create ../bin/landrop-wifi-arm64 ../bin/landrop-wifi-x86_64 -output ../bin/landrop-wifi
rm ../bin/landrop-wifi-arm64 ../bin/landrop-wifi-x86_64
codesign --force --sign - ../bin/landrop-wifi
