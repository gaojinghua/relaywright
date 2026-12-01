#!/bin/zsh
set -euo pipefail
project_dir=$(cd "$(dirname "$0")/.." && pwd)
architecture=$(uname -m)
case "$architecture" in
  arm64) node_arch=arm64; checksum=fceeebf57c1f4f18aa6aa92114e60e3a55fa8a31210fffac52a2886b24a957c6 ;;
  x86_64) node_arch=x64; checksum=fea7684ed898b204119a840a8283e7062eb61c5a185c1965996d2ebfc36ef666 ;;
  *) exit 2 ;;
esac
runtime_version=v24.23.0
runtime_name=node-${runtime_version}-darwin-${node_arch}
cache=${RELAYWRIGHT_BUILD_CACHE:-${TMPDIR:-/tmp}/relaywright-build}
mkdir -p "$cache" "$project_dir/dist"
archive="$cache/$runtime_name.tar.gz"
if [[ ! -f "$archive" ]]; then
  curl -fL --retry 2 "https://nodejs.org/dist/$runtime_version/$runtime_name.tar.gz" -o "$archive"
fi
actual=$(shasum -a 256 "$archive" | cut -d ' ' -f1)
[[ "$actual" == "$checksum" ]] || { print -u2 'Node archive checksum mismatch'; exit 1; }
build=$(mktemp -d "$cache/build.XXXXXXXX")
app="$build/image/Relaywright.app"
dest="$app/Contents"
mkdir -p "$dest/MacOS" "$dest/Resources/runtime" "$dest/Resources/app"
tar -xzf "$archive" -C "$build" "$runtime_name/bin/node" "$runtime_name/LICENSE"
cp "$build/$runtime_name/bin/node" "$dest/Resources/runtime/node"
cp "$build/$runtime_name/LICENSE" "$dest/Resources/runtime/Node-LICENSE"
xcrun swiftc -parse-as-library -O -target "$architecture-apple-macos14.0" -module-cache-path "$cache/swift-cache" "$project_dir/mac/Workbench.swift" -o "$dest/MacOS/Workbench"
xcrun swift -module-cache-path "$cache/swift-cache" "$project_dir/mac/Icon.swift" "$build/Relaywright.iconset"
iconutil -c icns "$build/Relaywright.iconset" -o "$dest/Resources/Relaywright.icns"
cp "$project_dir/mac/Info.plist" "$dest/Info.plist"
cp -R "$project_dir/app" "$project_dir/web" "$project_dir/server.mjs" "$project_dir/package.json" "$project_dir/package-lock.json" "$dest/Resources/app"
npm ci --prefix "$dest/Resources/app" --omit=dev --ignore-scripts --no-audit --no-fund
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
ln -s /Applications "$build/image/Applications"
ver=$("$dest/Resources/runtime/node" -p 'require(process.argv[1]).version' "$project_dir/package.json")
name="Relaywright-$ver-macOS-$node_arch.dmg"
hdiutil create -quiet -fs HFS+ -volname Relaywright -srcfolder "$build/image" -format UDZO "$build/$name"
hdiutil verify -quiet "$build/$name"
ditto "$app" "$project_dir/dist/Relaywright.app"
ditto "$build/$name" "$project_dir/dist/$name"
(cd "$project_dir/dist" && shasum -a 256 "$name" > "$name.sha256")
print "$project_dir/dist/$name"
