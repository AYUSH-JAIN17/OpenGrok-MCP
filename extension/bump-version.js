#!/usr/bin/env node

/**
 * Version bumper script
 * Increments patch version: x.y.z -> x.y.(z+1)
 * Run before packaging to auto-increment version
 */

const fs = require('fs');
const path = require('path');

const pkgPath = path.join(__dirname, 'package.json');
const lockPath = path.join(__dirname, 'package-lock.json');

// load current package.json
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

// parse version string
const parts = pkg.version.split('.');
const major = parseInt(parts[0]);
const minor = parseInt(parts[1]);
const patch = parseInt(parts[2]) || 0;

// bump patch
const newVersion = `${major}.${minor}.${patch + 1}`;

console.log(`Bumping version: ${pkg.version} -> ${newVersion}`);

// save updated package.json
pkg.version = newVersion;
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');

// update lockfile too if it exists
if (fs.existsSync(lockPath)) {
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  lock.version = newVersion;
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
}

console.log(`Done - now at ${newVersion}`);
process.exit(0);
