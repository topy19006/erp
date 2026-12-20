'use strict'
const api = window.licenseMaker
const $ = (id) => document.getElementById(id)

const PERPETUAL_EXPIRES_AT = '2099-12-31'
const FINGERPRINT_PATTERN = /^ALLAM-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/

const PRESET_DAYS = { 1: 1, 30: 30, 90: 90, 365: 365 }

let mode = 'days'
let preset = '365'
let lastFilePath = null

function show(el, visible) {
  el.classList.toggle('hidden', !visible)
}

function setChip(text, kind) {
  const chip = $('keyChip')
  chip.textContent = text
  chip.className = 'chip ' + (kind === 'ok' ? 'chip-ok' : kind === 'warn' ? 'chip-warn' : 'chip-muted')
}

function shortFingerprint(hex) {
  return hex ? hex.slice(0, 8) + '…' + hex.slice(-4) : ''
}

function renderKey(status) {
  if (status && status.hasKey) {
    const embedded = status.source === 'embedded'
    setChip(
      (status.matchesEmbedded ? '✓ ' : '⚠ ') +
        (embedded ? 'المفتاح مدمج' : 'المفتاح جاهز') +
        ' · ' +
        shortFingerprint(status.fingerprint),
      status.matchesEmbedded ? 'ok' : 'warn'
    )
    show($('changeKeyBtn'), !embedded)
    const warn = $('keyWarn')
    if (status.matchesEmbedded) {
      show(warn, false)
    } else {
      warn.textContent =
        (embedded ? 'المفتاح المدمج في الأداة مختلف' : 'المفتاح المحفوظ مختلف') +
        ' عن المفتاح اللي البرنامج بيتحقق بيه (' +
        shortFingerprint(status.embeddedFingerprint) +
        '). التراخيص اللي هتتولد ' +
        (embedded ? 'منها' : 'منه') +
        ' مش هتشتغل عند العميل' +
        (embedded ? ' — الأداة لازم تتبني من جديد بالمفتاح الصح.' : ' — غيّر المفتاح لو ده مش مقصود.')
      show(warn, true)
    }
    return true
  }
  setChip('مفيش مفتاح محفوظ', 'muted')
  return false
}

function showSetup(status) {
  show($('setupView'), true)
  show($('formView'), false)
  const err = $('setupError')
  if (status && status.broken && status.error) {
    err.textContent = 'المفتاح المحفوظ مش صالح: ' + status.error + ' — اختار المفتاح تاني.'
    show(err, true)
  } else {
    show(err, false)
  }
}

function showForm() {
  show($('setupView'), false)
  show($('formView'), true)
  $('customer').focus()
}

function normalizeFingerprint(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
}

function readNumber(id) {
  const raw = String($(id).value || '').trim()
  if (raw === '') return NaN
  const n = Number(raw)
  return Number.isInteger(n) ? n : NaN
}

function currentDays() {
  return readNumber('days')
}

function updatePreview() {
  const preview = $('expiryPreview')
  if (mode === 'perpetual') {
    preview.innerHTML = 'دائم — تاريخ الانتهاء في الملف: <span class="date-ltr">' + PERPETUAL_EXPIRES_AT + '</span>'
    return
  }
  const days = currentDays()
  if (!Number.isFinite(days) || days < 1) {
    preview.textContent = 'تاريخ الانتهاء: —'
    return
  }
  const expires = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const dateSpan = '<span class="date-ltr">' + expires + '</span>'
  preview.innerHTML =
    'تاريخ الانتهاء: ' + dateSpan + ' (وبعده ' + (readNumber('grace') || 0) + ' يوم سماح)'
}

function setPreset(next) {
  preset = next
  document.querySelectorAll('.preset').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.preset === next)
  })

  if (next === 'perpetual') {
    mode = 'perpetual'
    show($('daysWrap'), false)
  } else if (next === 'custom') {
    mode = 'days'
    show($('daysWrap'), true)
    $('days').focus()
  } else {
    mode = 'days'
    $('days').value = String(PRESET_DAYS[next])
    show($('daysWrap'), false)
  }
  updatePreview()
}

function clearError() {
  const box = $('formError')
  box.textContent = ''
  show(box, false)
  $('customer').classList.remove('invalid')
  $('fingerprint').classList.remove('invalid')
  $('days').classList.remove('invalid')
  $('grace').classList.remove('invalid')
}

function fail(message, fieldId) {
  const box = $('formError')
  box.textContent = message
  show(box, true)
  if (fieldId) {
    const field = $(fieldId)
    field.classList.add('invalid')
    field.focus()
  }
}

async function generate() {
  clearError()
  show($('resultCard'), false)

  const customerName = $('customer').value.trim()
  if (!customerName) return fail('اكتب اسم الشركة الأول.', 'customer')

  const fingerprint = normalizeFingerprint($('fingerprint').value)
  $('fingerprint').value = fingerprint
  if (!fingerprint) return fail('اكتب بصمة جهاز الشركة.', 'fingerprint')
  if (!FINGERPRINT_PATTERN.test(fingerprint)) {
    return fail(
      'بصمة الجهاز لازم تكون بالشكل ALLAM-XXXX-XXXX-XXXX-XXXX — أربع مجموعات، كل واحدة 4 حروف أو أرقام.',
      'fingerprint'
    )
  }

  const days = mode === 'perpetual' ? null : currentDays()
  if (mode !== 'perpetual' && (!Number.isFinite(days) || days < 1)) {
    return fail('عدد الأيام لازم يكون رقم صحيح 1 أو أكتر.', 'days')
  }

  const graceDays = readNumber('grace')
  if (!Number.isFinite(graceDays) || graceDays < 0 || graceDays > 365) {
    return fail('أيام السماح لازم تكون رقم صحيح من 0 إلى 365.', 'grace')
  }

  const button = $('generateBtn')
  button.disabled = true
  button.textContent = 'جارٍ التوليد…'
  try {
    const result = await api.generate({
      customerName,
      fingerprint,
      mode,
      days,
      graceDays
    })
    if (result && result.ok) {
      lastFilePath = result.filePath
      $('resultFile').textContent = result.fileName
      $('resultCustomer').textContent = result.customerName
      $('resultFp').textContent = result.fingerprint
      $('resultExpiry').textContent = result.perpetual
        ? 'دائم (' + result.expiresAt + ')'
        : result.expiresAt
      show($('formCard'), false)
      show($('resultCard'), true)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } else if (result && result.canceled) {
      /* المستخدم قفل نافذة الحفظ — مفيش حاجة نعملها */
    } else {
      fail((result && result.error) || 'حصل خطأ مش معروف أثناء التوليد.')
    }
  } catch (error) {
    fail('حصل خطأ: ' + (error && error.message ? error.message : String(error)))
  } finally {
    button.disabled = false
    button.textContent = 'توليد الترخيص'
  }
}

async function pickKey() {
  show($('setupError'), false)
  const result = await api.chooseKey()
  if (!result || result.canceled) return
  if (result.error) {
    const err = $('setupError')
    err.textContent = result.error
    show(err, true)
    return
  }
  renderKey(result)
  showForm()
}

function init() {
  document.querySelectorAll('.preset').forEach((btn) => {
    btn.addEventListener('click', () => setPreset(btn.dataset.preset))
  })

  $('fingerprint').addEventListener('input', (event) => {
    const input = event.target
    const caretEnd = input.selectionStart === input.value.length
    input.value = normalizeFingerprint(input.value)
    if (caretEnd) input.setSelectionRange(input.value.length, input.value.length)
    input.classList.toggle('invalid', input.value !== '' && !FINGERPRINT_PATTERN.test(input.value))
  })

  $('days').addEventListener('input', updatePreview)
  $('grace').addEventListener('input', updatePreview)

  $('generateBtn').addEventListener('click', generate)
  $('pickKeyBtn').addEventListener('click', pickKey)
  $('changeKeyBtn').addEventListener('click', pickKey)
  $('revealBtn').addEventListener('click', () => {
    if (lastFilePath) api.reveal(lastFilePath)
  })
  $('againBtn').addEventListener('click', () => {
    show($('resultCard'), false)
    show($('formCard'), true)
    $('customer').value = ''
    $('fingerprint').value = ''
    $('fingerprint').classList.remove('invalid')
    clearError()
    $('customer').focus()
  })
  $('closeBtn').addEventListener('click', () => api.close())

  ;['customer', 'fingerprint', 'days', 'grace'].forEach((id) => {
    $(id).addEventListener('keydown', (event) => {
      if (event.key === 'Enter') generate()
    })
  })

  api.keyStatus().then((status) => {
    const hasKey = renderKey(status)
    if (hasKey) showForm()
    else showSetup(status)
  })
}

init()
