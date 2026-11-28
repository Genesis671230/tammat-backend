#!/usr/bin/env node
/**
 * Create (or reset) the demo staff accounts: one admin, one Amer officer.
 *   node scripts/seed-demo-staff.js
 * Uses DB_URL + DB from .env. Passwords are generated fresh on every run and written to
 * DEMO_CREDENTIALS.local.md (git-ignored) — they are never printed.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') })
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const mongoose = require('mongoose')
const bcrypt = require('bcrypt')

const ACCOUNTS = [
  { email: 'demo-admin@tmmt.ae', firstName: 'Demo', lastName: 'Admin', role: 'admin', home: '/admin' },
  { email: 'demo-amer@tmmt.ae', firstName: 'Demo', lastName: 'Amer Officer', role: 'amer', home: '/amer-dashboard', company: 'TMMT' },
]

const genPassword = () => 'Tmmt-' + crypto.randomBytes(9).toString('base64url')

async function main() {
  const url = process.env.DB_URL
  const dbName = process.env.DB
  if (!url || !dbName) throw new Error('DB_URL and DB must be set in .env')
  await mongoose.connect(url, { dbName, serverSelectionTimeoutMS: 15000 })
  const users = mongoose.connection.db.collection('users')

  const lines = []
  for (const a of ACCOUNTS) {
    const password = genPassword()
    const now = new Date()
    await users.updateOne(
      { email: a.email },
      {
        $set: {
          firstName: a.firstName,
          lastName: a.lastName,
          fullName: `${a.firstName} ${a.lastName}`,
          role: a.role,
          status: 'active',
          deleted: false,
          password: await bcrypt.hash(password, 10),
          ...(a.company ? { company: a.company } : {}),
          updatedAt: now,
        },
        $setOnInsert: { email: a.email, createdAt: now },
      },
      { upsert: true },
    )
    lines.push(`| ${a.role} | ${a.email} | \`${password}\` | ${a.home} |`)
  }

  const file = path.join(__dirname, '..', 'DEMO_CREDENTIALS.local.md')
  fs.writeFileSync(
    file,
    [
      '# TMMT demo staff logins',
      '',
      `Database: \`${dbName}\` (${url.includes('127.0.0.1') || url.includes('localhost') ? 'local' : 'remote'}) · generated ${new Date().toISOString()}`,
      'Sign in at /auth, then open the page in the last column. Re-running the seed script resets these passwords.',
      '',
      '| Role | Email | Password | Page |',
      '|---|---|---|---|',
      ...lines,
      '',
    ].join('\n'),
    { mode: 0o600 },
  )
  console.log(`Seeded ${ACCOUNTS.length} staff accounts in "${dbName}". Credentials written to ${file}`)
  await mongoose.disconnect()
}

main().catch((e) => {
  console.error('Seed failed:', e.message)
  process.exit(1)
})
