#!/usr/bin/env bash
echo "=== Exclusive Mirror Pro Desktop Builder ==="
echo "Installing root dependencies & building frontend/backend..."
npm install
npm run build

echo "Entering desktop folder & installing electron packager..."
cd desktop
npm install

if [[ "$OSTYPE" == "darwin"* ]]; then
    echo "Building macOS DMG & ZIP..."
    npm run dist:mac
else
    echo "Building Linux AppImage & DEB..."
    npm run dist:linux
fi

echo "Build complete! Check desktop/release/ folder for your installer."
