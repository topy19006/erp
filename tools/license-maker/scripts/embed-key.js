#!/usr/bin/env node
'use strict'
/**
 * يدمج مفتاح التوقيع جوه الأداة كملف مولّد (core/embedded-key.js).
 * الملف المولّد مش متتبَّع في git — بيتولد وقت البناء بس.
 *
 *   node tools/license-maker/scripts/embed-key.js <private.pem>
 *
 * المفتاح بيتخزن مشوّش (XOR + base64 + تقطيع) عشان ميظهرش كنص واضح
 * في strings على الـexe. ده مش حماية حقيقية — أي حد معاه الـexe يقدر
 * يستخرجه لو حاول؛ الحماية الحقيقية إن الأداة دي لمحمد بس.
 */
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const source = process.argv[2]
if (!source) {
  console.error('usage: node tools/license-maker/scripts/embed-key.js <private.pem>')
  process.exit(2)
}

const pem = fs.readFileSync(source, 'utf8').trim() + '\n'
const key = crypto.createPrivateKey(pem)
if (key.asymmetricKeyType !== 'ed25519') {
  console.error('المفتاح لازم يكون Ed25519 — النوع: ' + key.asymmetricKeyType)
  process.exit(1)
}

const MASK = 'allam-license-maker-2026'
const mask = Buffer.from(MASK, 'utf8')
const bytes = Buffer.from(pem, 'utf8')
const xored = Buffer.alloc(bytes.length)
for (let i = 0; i < bytes.length; i += 1) xored[i] = bytes[i] ^ mask[i % mask.length]

const chunks = xored.toString('base64').match(/.{1,48}/g) || []

const output = `'use strict'
/*
 * ملف مولّد آليًا — مش متتبَّع في git.
 * بيتولد بـ: node tools/license-maker/scripts/embed-key.js <private.pem>
 */
const MASK = '${MASK}'
const CHUNKS = ${JSON.stringify(chunks, null, 2)}

function getEmbeddedPrivateKeyPem() {
  const raw = Buffer.from(CHUNKS.join(''), 'base64')
  const mask = Buffer.from(MASK, 'utf8')
  const plain = Buffer.alloc(raw.length)
  for (let i = 0; i < raw.length; i += 1) plain[i] = raw[i] ^ mask[i % mask.length]
  return plain.toString('utf8')
}

module.exports = { getEmbeddedPrivateKeyPem }
`

const target = path.join(__dirname, '..', 'core', 'embedded-key.js')
fs.writeFileSync(target, output, 'utf8')
console.log('embedded -> ' + target + ' (' + chunks.length + ' chunks)')
