#!/usr/bin/env node
// CLI helper to generate a secure scrypt ADMIN_PASSWORD_HASH and ADMIN_SESSION_SECRET
// Usage:
//   node scripts/hash-password.mjs "YourStrongPasswordHere"
//   or interactive prompt: node scripts/hash-password.mjs

import crypto from 'node:crypto';
import readline from 'node:readline';

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$16384$8$1$${salt}$${derived}`;
}

function generateSessionSecret() {
  return crypto.randomBytes(32).toString('hex');
}

function output(password) {
  if (!password || password.length < 10) {
    console.error('Error: Please choose a strong password of at least 10 characters.');
    process.exit(1);
  }
  const hash = hashPassword(password);
  const secret = generateSessionSecret();
  console.log('\nPaste these into Vercel -> Settings -> Environment Variables (Production):\n');
  console.log(`ADMIN_PASSWORD_HASH=${hash}`);
  console.log(`ADMIN_SESSION_SECRET=${secret}\n`);
  console.log('(Keep these secret — never commit them to Git.)\n');
}

const argPw = process.argv[2];
if (argPw) {
  output(argPw);
} else {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question('Enter new admin password (min 10 chars): ', answer => {
    rl.close();
    output(answer.trim());
  });
}
