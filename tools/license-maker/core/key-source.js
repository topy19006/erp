'use strict'
/**
 * مصدر مفتاح التوقيع: المفتاح المدمج في الأداة (لو موجود)، وإلا الملف اللي
 * المستخدم اختاره. الملف المدمج بيتولد وقت البناء بـscripts/embed-key.js.
 */
const fs = require('fs')

function embeddedPrivateKeyPem() {
  try {
    const mod = require('./embedded-key')
    const pem = mod.getEmbeddedPrivateKeyPem()
    return typeof pem === 'string' && pem.indexOf('PRIVATE KEY') !== -1 ? pem : null
  } catch {
    return null
  }
}

function resolvePrivateKey(storedKeyPath) {
  const embedded = embeddedPrivateKeyPem()
  if (embedded) return { pem: embedded, source: 'embedded' }
  if (storedKeyPath && fs.existsSync(storedKeyPath)) {
    return { pem: fs.readFileSync(storedKeyPath, 'utf8'), source: 'file' }
  }
  return null
}

module.exports = { embeddedPrivateKeyPem, resolvePrivateKey }
