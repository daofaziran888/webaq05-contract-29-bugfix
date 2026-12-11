export const formats = ['正文', '强调', '重点', '删除线'] as const
export const scopes = ['对方可阅', '仅供经办'] as const
const storageKey = 'contract-review-desk:circulation:v1'
const maxIntakeSize = 256 * 1024

export type Format = (typeof formats)[number]
export type Scope = (typeof scopes)[number]
export type Section = { id: string; text: string; format: Format; scope: Scope }
export type Packet = {
  documentId: string
  revision: string
  counterparty: string
  sections: Section[]
}
export type Review = { packet: Packet; state: '待审阅' | '已签发' | '已退回'; reason: string }
export type Copy = {
  reference: string
  documentId: string
  revision: string
  counterparty: string
  sections: Section[]
  issuedAt: string
}
/** 收件人从某一份交付正文生成、并经正文摘要核对的实收回执。 */
export type Receipt = {
  reference: string
  copyDigest: string
  acknowledgedAt: string
  generatedAt?: string
}
/** 经办人交班时手工记下的收到时间；独立留存，任何回执载入都不得覆盖。 */
export type ManualRegistration = {
  at: string
  recordedAt: string
  note: string
  deadlineAt: string | null
}
/** 档案员依据经核对的真实回执出具的更正凭据，把手工时间更正为实收时间。 */
export type CorrectionCredential = {
  kind: 'receipt-correction'
  correctionId: string
  reference: string
  copyDigest: string
  manualAt: string | null
  correctedReceivedAt: string
  receipt: Receipt
  issuedAt: string
  issuedBy: string
  reason: string
}
export type ArchiveBasis = 'manual' | 'receipt' | 'correction'
export const archiveBasisLabels: Record<ArchiveBasis, string> = {
  manual: '手工登记凭据',
  receipt: '实收回执',
  correction: '更正凭据',
}
/** 归档结案时对“最终确认哪份正文、哪个收到时间、依据哪笔凭据”的留痕。 */
export type ArchiveConfirmation = {
  archivedAt: string
  reference: string
  copyDigest: string
  receivedAt: string
  basis: ArchiveBasis
  correctionId?: string
  actor?: string
}
export type LedgerEntry = { seq: number; at: string; type: string; label: string }
export type Delivery = {
  copy: Copy
  /** 兼容旧字段：结案后等于最终确认的收到时间；结案前仅作过渡展示。 */
  acknowledgedAt: string | null
  archivedAt: string | null
  receipt?: Receipt
  manual?: ManualRegistration | null
  correction?: CorrectionCredential | null
  archive?: ArchiveConfirmation | null
  ledger?: LedgerEntry[]
}
export type ReturnedEdit = { reference: string; copyDigest: string; sectionId: string; replacement: string }
export type ReplyRecord = { edit: ReturnedEdit; nextReference: string | null }
export type Dispatch = {
  id: string
  recipient: string
  references: string[]
  createdAt: string
}
export type Docket = { reviews: Review[]; deliveries: Delivery[]; replies: ReplyRecord[]; dispatches: Dispatch[] }
/** 经办人交给档案员的带手工时间交接材料（内部渠道，可含经办附注，不含段落正文）。 */
export type HandoverRecord = {
  kind: 'manual-handover'
  reference: string
  documentId: string
  revision: string
  counterparty: string
  issuedAt: string
  copyDigest: string
  manual: ManualRegistration
  exportedAt: string
}
/** 归档核对单：只记录最终凭据与正文摘要，不携带经办附注或内部段落。 */
export type ArchiveRecord = {
  kind: 'archive-record'
  exportedAt: string
  confirmation: ArchiveConfirmation
  copy: Pick<Copy, 'reference' | 'documentId' | 'revision' | 'counterparty' | 'issuedAt'>
  receipt?: Receipt
  manualAt: string | null
}
export type Reconciliation = {
  manualAt: string | null
  receiptAt: string | null
  correctedAt: string | null
  deadlineAt: string | null
  ordering: 'unknown' | 'manual-later' | 'manual-earlier' | 'equal'
  suggestedBasis: ArchiveBasis
}

export const samplePacket: Packet = {
  documentId: 'HT-041', revision: 'R1', counterparty: '北岭设备合作方',
  sections: [
    { id: 'delivery', text: '验收件周五 16 时交接', format: '重点', scope: '对方可阅' },
    { id: 'legal-note', text: '经办律师另行确认备用验收人', format: '强调', scope: '仅供经办' },
  ],
}

function text(value: unknown, label: string, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) {
    throw new Error(`${label}需要填写，且最多 ${maximum} 个字符`)
  }
  return value.trim()
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}无效`)
  return value as Record<string, unknown>
}

function editionId(value: unknown, label: string): string {
  const id = text(value, label, 48)
  if (!/^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/.test(id)) throw new Error(`${label}只能使用字母、数字、点、连字符和下划线`)
  return id
}

function referenceId(value: unknown, label: string): string {
  const id = text(value, label, 96)
  if (!/^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*\/[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/.test(id)) {
    throw new Error(`${label}应为“合同编号/版本”形式`)
  }
  return id
}

function parseDocument(input: string, label: string, maxSize = maxIntakeSize): Record<string, unknown> {
  if (new TextEncoder().encode(input).length > maxSize) throw new Error(`${label}超过 ${maxSize / 1024} KiB`)
  let value: unknown
  try {
    value = JSON.parse(input)
  } catch {
    throw new Error(`${label}需要使用 JSON 格式`)
  }
  return record(value, label)
}

export function readPacket(input: string): Packet {
  return parsePacket(parseDocument(input, '收件材料'))
}

function parsePacket(raw: Record<string, unknown>): Packet {
  if (!Array.isArray(raw.sections) || !raw.sections.length || raw.sections.length > 100) {
    throw new Error('材料需要包含 1 至 100 段内容')
  }
  const known = new Set<string>()
  const sections = raw.sections.map((value: unknown, index: number): Section => {
    const item = record(value, `第 ${index + 1} 段`)
    const id = editionId(item.id, '段落编号')
    if (known.has(id)) throw new Error(`段落编号重复：${id}`)
    known.add(id)
    const format = formats.find(candidate => candidate === item.format)
    const scope = scopes.find(candidate => candidate === item.scope)
    if (!format || !scope) throw new Error(`段落 ${id} 的格式或阅览范围无效`)
    return { id, format, scope, text: text(item.text, '段落正文', 2000) }
  })
  return {
    documentId: editionId(raw.documentId, '合同编号'),
    revision: editionId(raw.revision, '材料版本'),
    counterparty: text(raw.counterparty, '交付对象', 120),
    sections,
  }
}

export function packetKey(packet: Packet): string {
  return `${packet.documentId}/${packet.revision}`
}

export function counterpartySections(packet: Packet): Section[] {
  return packet.sections.filter(section => section.scope === '对方可阅')
}

function emptyDocket(): Docket {
  return { reviews: [], deliveries: [], replies: [], dispatches: [] }
}

function migrateManual(raw: unknown): ManualRegistration | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  if (typeof item.at !== 'string') return null
  return {
    at: item.at,
    recordedAt: typeof item.recordedAt === 'string' ? item.recordedAt : item.at,
    note: typeof item.note === 'string' ? item.note : '',
    deadlineAt: typeof item.deadlineAt === 'string' ? item.deadlineAt : null,
  }
}

function migrateDelivery(raw: unknown): Delivery {
  const item = record(raw, '签发记录')
  const copy = record(item.copy, '交付件') as unknown as Copy
  const acknowledgedAt = typeof item.acknowledgedAt === 'string' ? item.acknowledgedAt : null
  const archivedAt = typeof item.archivedAt === 'string' ? item.archivedAt : null
  const delivery: Delivery = {
    copy,
    acknowledgedAt,
    archivedAt,
    receipt: item.receipt as Receipt | undefined,
    manual: migrateManual(item.manual),
    correction: item.correction as CorrectionCredential | null | undefined ?? null,
    archive: item.archive as ArchiveConfirmation | null | undefined ?? null,
    ledger: Array.isArray(item.ledger) ? (item.ledger as LedgerEntry[]) : [],
  }
  // 旧版本只有一个 acknowledgedAt：在没有实收回执的情况下，它就是当时的手工登记时间。
  if (!delivery.manual && !delivery.receipt && acknowledgedAt) {
    delivery.manual = { at: acknowledgedAt, recordedAt: acknowledgedAt, note: '升级前已登记的手工时间', deadlineAt: null }
  }
  // 旧版本已归档但没有结案确认：补一份可核对的结案留痕。
  if (!delivery.archive && archivedAt) {
    delivery.archive = {
      archivedAt,
      reference: copy.reference ?? '',
      copyDigest: delivery.receipt?.copyDigest ?? delivery.correction?.copyDigest ?? '',
      receivedAt: acknowledgedAt ?? archivedAt,
      basis: delivery.correction ? 'correction' : delivery.receipt ? 'receipt' : 'manual',
    }
  }
  return delivery
}

export function loadDocket(storage: Storage): Docket {
  const saved = storage.getItem(storageKey)
  if (!saved) return emptyDocket()
  const parsed = JSON.parse(saved) as Partial<Docket>
  return {
    reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
    deliveries: Array.isArray(parsed.deliveries) ? parsed.deliveries.map(migrateDelivery) : [],
    replies: Array.isArray(parsed.replies) ? parsed.replies : [],
    dispatches: Array.isArray(parsed.dispatches) ? parsed.dispatches : [],
  }
}

export function saveDocket(storage: Storage, docket: Docket): void {
  storage.setItem(storageKey, JSON.stringify(docket))
}

export function updateDocket(storage: Storage, change: (current: Docket) => void): Docket {
  const current = loadDocket(storage)
  change(current)
  saveDocket(storage, current)
  return current
}

export function register(docket: Docket, packet: Packet) {
  if (docket.reviews.some(review => packetKey(review.packet) === packetKey(packet))) {
    throw new Error('同一合同和版本已经登记，请打开原审阅记录')
  }
  docket.reviews.push({ packet, state: '待审阅', reason: '' })
}

export function issue(docket: Docket, key: string, date: string) {
  const review = pendingReview(docket, key)
  const { documentId, revision, counterparty } = review.packet
  const sections = counterpartySections(review.packet)
  if (!sections.length) throw new Error('材料没有可交付正文，无法签发')
  const copy = { reference: key, documentId, revision, counterparty, sections, issuedAt: timestamp(date) }
  docket.deliveries.push({ copy, acknowledgedAt: null, archivedAt: null, manual: null, correction: null, archive: null, ledger: [] })
  review.state = '已签发'
}

export function returnForChange(docket: Docket, key: string, reason: string) {
  const review = pendingReview(docket, key)
  review.reason = text(reason, '退回原因', 1000)
  review.state = '已退回'
}

function pendingReview(docket: Docket, key: string): Review {
  const review = docket.reviews.find(item => packetKey(item.packet) === key)
  if (!review || review.state !== '待审阅') throw new Error('这份材料已办结，请重新打开记录核对')
  return review
}

function findDelivery(docket: Docket, reference: string): Delivery {
  const delivery = docket.deliveries.find(item => item.copy.reference === reference)
  if (!delivery) throw new Error('请先选中要办理的签发件')
  return delivery
}

function addLedger(delivery: Delivery, type: string, label: string, at?: string): void {
  const entry: LedgerEntry = {
    seq: (delivery.ledger?.length ?? 0) + 1,
    at: at ?? new Date().toISOString(),
    type,
    label,
  }
  if (!delivery.ledger) delivery.ledger = []
  delivery.ledger.push(entry)
}

function timestamp(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    throw new Error('签发或收件时间无效（需要带毫秒的 UTC ISO 时间）')
  }
  const date = new Date(value)
  if (!Number.isFinite(date.valueOf()) || date.toISOString() !== value) throw new Error('签发或收件时间无效')
  return value
}

export function isValidTimestamp(value: unknown): value is string {
  try {
    timestamp(value)
    return true
  } catch {
    return false
  }
}

/** 把 datetime-local 控件的本地墙钟值转换为严格 ISO；空值回退当前时间。 */
export function localInputToIso(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return new Date().toISOString()
  const date = new Date(trimmed)
  if (!Number.isFinite(date.valueOf())) throw new Error('时间格式无效')
  return date.toISOString()
}

/** 转为 datetime-local 控件需要的本地 `YYYY-MM-DDTHH:mm:ss`。 */
export function isoToLocalInput(value: string): string {
  const date = new Date(value)
  if (!Number.isFinite(date.valueOf())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (!Number.isFinite(date.valueOf())) return value
  return date.toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  })
}

export function readCopy(input: string): Copy {
  const raw = parseDocument(input, '交付件')
  const { documentId, revision, counterparty, sections } = parsePacket(raw)
  const reference = `${documentId}/${revision}`
  if (raw.reference !== reference || sections.some(section => section.scope !== '对方可阅')) {
    throw new Error('该文件无法作为交付件查阅')
  }
  return { reference, documentId, revision, counterparty, sections, issuedAt: timestamp(raw.issuedAt) }
}

export async function digestText(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function copyDigest(copy: Copy): Promise<string> {
  const stable = readCopy(JSON.stringify(copy))
  return digestText(JSON.stringify(stable))
}

export async function makeReceipt(copy: Copy): Promise<Receipt> {
  const now = new Date().toISOString()
  return { reference: copy.reference, copyDigest: await copyDigest(copy), acknowledgedAt: now, generatedAt: now }
}

export async function verifyReceipt(input: string, copy: Copy): Promise<Receipt> {
  const raw = parseDocument(input, '收件回执')
  const digest = await copyDigest(copy)
  if (raw.reference !== copy.reference || raw.copyDigest !== digest) throw new Error('该回执与选中的签发件不匹配（编号相同但正文不一致，或回执并非从这份 R1 生成）')
  const acknowledgedAt = timestamp(raw.acknowledgedAt)
  if (acknowledgedAt < copy.issuedAt) throw new Error('收件时间早于首次出件时间，回执无效')
  const receipt: Receipt = { reference: copy.reference, copyDigest: digest, acknowledgedAt }
  if (raw.generatedAt !== undefined) receipt.generatedAt = timestamp(raw.generatedAt)
  return receipt
}

// ────────────────────────────────────────────────────────
// 手工登记凭据：只增不改，绝不被回执覆盖
// ────────────────────────────────────────────────────────

export type RegisterManualOptions = { note?: string; deadlineAt?: string | null; recordedAt?: string }

export function registerManual(
  docket: Docket,
  reference: string,
  at: string,
  options: RegisterManualOptions | string = {},
): ManualRegistration {
  const opts: RegisterManualOptions = typeof options === 'string' ? { note: options } : (options ?? {})
  const delivery = findDelivery(docket, reference)
  const when = timestamp(at)
  const recordedAt = opts.recordedAt ? timestamp(opts.recordedAt) : new Date().toISOString()
  const note = opts.note ? text(opts.note, '交班附注', 1000) : ''
  const deadlineAt = opts.deadlineAt ? timestamp(opts.deadlineAt) : null
  if (delivery.archive) throw new Error('该交付件已经归档结案，手工登记不能补改；只能核对同一已办档案')
  if (delivery.manual) {
    if (delivery.manual.at === when && delivery.manual.note === note && delivery.manual.deadlineAt === deadlineAt) {
      return delivery.manual
    }
    throw new Error('手工登记的收到时间已经保存，不能覆盖；时间更正请用核对通过的真实回执出具更正凭据')
  }
  const manual: ManualRegistration = { at: when, recordedAt, note, deadlineAt }
  delivery.manual = manual
  if (!delivery.acknowledgedAt) delivery.acknowledgedAt = when
  addLedger(delivery, 'manual-registered', `手工登记收件时间 ${when}${deadlineAt ? `；接班截止 ${deadlineAt}` : ''}`)
  return manual
}

/** 旧版快捷入口：以当前时间手工登记。 */
export function acknowledge(docket: Docket, reference: string, date: string) {
  return registerManual(docket, reference, date)
}

// ────────────────────────────────────────────────────────
// 实收回执：核对正文摘要后独立登记，保留手工时间
// ────────────────────────────────────────────────────────

export function recordReceipt(docket: Docket, receipt: Receipt): void {
  const delivery = findDelivery(docket, receipt.reference)
  if (delivery.archive || delivery.archivedAt) {
    throw new Error('该签发件已经归档结案，不能再登记新的收件回执；只能核对同一已办档案')
  }
  if (delivery.receipt) {
    if (delivery.receipt.acknowledgedAt === receipt.acknowledgedAt && delivery.receipt.copyDigest === receipt.copyDigest) {
      return
    }
    throw new Error('该签发件已有核对通过的实收回执，不得再登记冲突的实收时间或正文')
  }
  delivery.receipt = { ...receipt }
  addLedger(delivery, 'receipt-recorded', `核对通过实收回执：实际收到时间 ${receipt.acknowledgedAt}`)
}

/** 工作台载入回执时的纵深校验：重新计算当前签发正文摘要，错误正文一律不得登记。 */
export async function recordVerifiedReceipt(docket: Docket, receipt: Receipt): Promise<void> {
  const delivery = findDelivery(docket, receipt.reference)
  const digest = await copyDigest(delivery.copy)
  if (digest !== receipt.copyDigest) {
    throw new Error('回执与当前 R1 交付正文不匹配：编号相同但正文不同，错误正文不得结案')
  }
  recordReceipt(docket, receipt)
}

// ────────────────────────────────────────────────────────
// 手工交接材料（经办 → 档案员，内部渠道）
// ────────────────────────────────────────────────────────

export async function buildManualHandover(docket: Docket, reference: string, exportedAt: string = new Date().toISOString()): Promise<HandoverRecord> {
  const delivery = findDelivery(docket, reference)
  if (!delivery.manual) throw new Error('还没有手工登记时间，无法出具带手工时间的交接材料')
  return {
    kind: 'manual-handover',
    reference: delivery.copy.reference,
    documentId: delivery.copy.documentId,
    revision: delivery.copy.revision,
    counterparty: delivery.copy.counterparty,
    issuedAt: delivery.copy.issuedAt,
    copyDigest: await copyDigest(delivery.copy),
    manual: { ...delivery.manual },
    exportedAt: timestamp(exportedAt),
  }
}

export function readHandoverRecord(input: string): HandoverRecord {
  const raw = parseDocument(input, '手工交接材料')
  if (raw.kind !== 'manual-handover') throw new Error('该文件不是手工交接材料')
  const reference = referenceId(raw.reference, '签发编号')
  const manualRaw = record(raw.manual, '手工登记')
  return {
    kind: 'manual-handover',
    reference,
    documentId: editionId(raw.documentId, '合同编号'),
    revision: editionId(raw.revision, '材料版本'),
    counterparty: text(raw.counterparty, '交付对象', 120),
    issuedAt: timestamp(raw.issuedAt),
    copyDigest: text(raw.copyDigest, '正文核对码', 128),
    manual: {
      at: timestamp(manualRaw.at),
      recordedAt: timestamp(manualRaw.recordedAt),
      note: typeof manualRaw.note === 'string' ? manualRaw.note.slice(0, 1000) : '',
      deadlineAt: manualRaw.deadlineAt ? timestamp(manualRaw.deadlineAt) : null,
    },
    exportedAt: timestamp(raw.exportedAt),
  }
}

export async function verifyHandoverRecord(input: string, copy: Copy): Promise<HandoverRecord> {
  const record = readHandoverRecord(input)
  const digest = await copyDigest(copy)
  if (record.reference !== copy.reference || record.copyDigest !== digest || record.issuedAt !== copy.issuedAt) {
    throw new Error('手工交接材料与选中的签发件不匹配')
  }
  return record
}

export function applyHandover(docket: Docket, handover: HandoverRecord): ManualRegistration {
  const delivery = findDelivery(docket, handover.reference)
  if (delivery.archive) throw new Error('该交付件已归档结案，不能再补交手工交接材料；只能核对同一已办档案')
  if (delivery.manual) {
    if (delivery.manual.at === handover.manual.at) return delivery.manual
    throw new Error('本档已有不同的手工登记时间，不能用交接材料覆盖；请走更正凭据流程')
  }
  delivery.manual = { ...handover.manual }
  if (!delivery.acknowledgedAt) delivery.acknowledgedAt = handover.manual.at
  addLedger(delivery, 'handover-applied', `补交手工交接材料：手工时间 ${handover.manual.at}`)
  return delivery.manual
}

// ────────────────────────────────────────────────────────
// 档案员更正凭据（真实回执 → 更正时间；可在结案前或结案后出具）
// ────────────────────────────────────────────────────────

function safeReference(reference: string): string {
  return reference.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'R1'
}

export type IssueCorrectionOptions = { at: string; issuedBy?: string; reason?: string; correctionId?: string }

export function issueCorrection(docket: Docket, reference: string, options: IssueCorrectionOptions): CorrectionCredential {
  const delivery = findDelivery(docket, reference)
  const issuedAt = timestamp(options.at)
  if (!delivery.receipt) throw new Error('请先核对收件人从 R1 实际生成的回执，再用真回执出具更正凭据')
  const receipt = delivery.receipt
  if (delivery.correction) {
    const existing = delivery.correction
    if (existing.correctedReceivedAt === receipt.acknowledgedAt && existing.copyDigest === receipt.copyDigest) {
      return existing
    }
    throw new Error('该签发件已出具与现有真回执冲突的更正凭据，不得重复出具冲突更正')
  }
  // 结案后才补出更正凭据时，结案采用的收到时间必须与真回执一致。
  if (delivery.archive && delivery.archive.receivedAt !== receipt.acknowledgedAt) {
    throw new Error('原档已按其他收到时间结案，更正凭据不能改变已确认的归档时间，请核对同一已办档案')
  }
  const correctionId = options.correctionId?.trim()
    ? editionId(options.correctionId, '更正凭据编号')
    : `CORR-${safeReference(reference)}-${issuedAt.replace(/[^0-9]/g, '').slice(0, 14)}`
  const reason = options.reason?.trim()
    ? text(options.reason, '更正事由', 1000)
    : '手工登记时间与经核对的真实收件回执不一致，按真实回执更正本班归档收到时间'
  const issuedBy = options.issuedBy?.trim() ? text(options.issuedBy, '出证人', 60) : '档案员'
  const correction: CorrectionCredential = {
    kind: 'receipt-correction',
    correctionId,
    reference,
    copyDigest: receipt.copyDigest,
    manualAt: delivery.manual?.at ?? null,
    correctedReceivedAt: receipt.acknowledgedAt,
    receipt: { ...receipt },
    issuedAt,
    issuedBy,
    reason,
  }
  delivery.correction = correction
  addLedger(
    delivery,
    'correction-issued',
    `档案员出具更正凭据 ${correctionId}：${correction.manualAt ?? '无手工登记'} 更正为 ${correction.correctedReceivedAt}`,
    issuedAt,
  )
  return correction
}

export async function verifyCorrectionFile(input: string, copy: Copy): Promise<CorrectionCredential> {
  const raw = parseDocument(input, '更正凭据', 16 * 1024)
  if (raw.kind !== 'receipt-correction') throw new Error('该文件不是档案员更正凭据')
  const digest = await copyDigest(copy)
  if (raw.reference !== copy.reference || raw.copyDigest !== digest) {
    throw new Error('更正凭据与选中的签发件正文不匹配（编号相同但正文不一致）')
  }
  const receipt = await verifyReceipt(JSON.stringify(record(raw.receipt, '更正凭据附带的回执')), copy)
  if (raw.correctedReceivedAt !== receipt.acknowledgedAt) {
    throw new Error('更正凭据的更正时间与附带的真实回执不一致')
  }
  const correctionId = editionId(raw.correctionId, '更正凭据编号')
  const issuedAt = timestamp(raw.issuedAt)
  const issuedBy = text(raw.issuedBy, '出证人', 60)
  const reason = text(raw.reason, '更正事由', 1000)
  const manualAt = raw.manualAt === null || raw.manualAt === undefined ? null : timestamp(raw.manualAt)
  return {
    kind: 'receipt-correction',
    correctionId,
    reference: copy.reference,
    copyDigest: digest,
    manualAt,
    correctedReceivedAt: receipt.acknowledgedAt,
    receipt,
    issuedAt,
    issuedBy,
    reason,
  }
}

export function applyCorrection(docket: Docket, correction: CorrectionCredential): CorrectionCredential {
  const delivery = findDelivery(docket, correction.reference)
  if (delivery.correction) {
    const existing = delivery.correction
    if (existing.correctionId === correction.correctionId &&
      existing.correctedReceivedAt === correction.correctedReceivedAt &&
      existing.copyDigest === correction.copyDigest) {
      return existing
    }
    throw new Error('本档已有更正凭据，载入的更正凭据与之冲突；只能核对同一已办档案')
  }
  if (delivery.receipt) {
    if (delivery.receipt.copyDigest !== correction.receipt.copyDigest ||
      delivery.receipt.acknowledgedAt !== correction.receipt.acknowledgedAt) {
      throw new Error('更正凭据附带的实收回执与本档已核对回执冲突，不得登记第二个实收时间')
    }
  } else {
    // 接班人账号只有原签发件、尚未载入回执时，凭更正凭据内嵌的已核对回执补登实收凭据。
    delivery.receipt = { ...correction.receipt }
  }
  if (delivery.archive && delivery.archive.receivedAt !== correction.correctedReceivedAt) {
    throw new Error('原档已按其他时间结案，该更正凭据与同一已办档案冲突')
  }
  delivery.correction = correction
  addLedger(delivery, 'correction-imported', `载入更正凭据 ${correction.correctionId}，更正后收到时间 ${correction.correctedReceivedAt}`)
  return correction
}

// ────────────────────────────────────────────────────────
// 归档结案：显式选择最终凭据，校验正文摘要，幂等只核对同一档案
// ────────────────────────────────────────────────────────

export type CloseArchiveChoice = { basis: ArchiveBasis; at: string; actor?: string }

export async function closeArchive(docket: Docket, reference: string, choice: CloseArchiveChoice): Promise<ArchiveConfirmation> {
  const delivery = findDelivery(docket, reference)
  const at = timestamp(choice.at)
  // 同一交付件只允许一份结案确认：再次办理只返回同一已办档案。
  if (delivery.archive) return delivery.archive

  let receivedAt: string
  let copyDigestValue: string
  let correctionId: string | undefined

  if (choice.basis === 'manual') {
    if (!delivery.manual) throw new Error('没有手工登记凭据，不能以手工登记结案')
    receivedAt = delivery.manual.at
    copyDigestValue = await copyDigest(delivery.copy)
  } else if (choice.basis === 'receipt') {
    if (!delivery.receipt) throw new Error('没有核对通过的实收回执，不能以实收凭据结案')
    copyDigestValue = await copyDigest(delivery.copy)
    if (copyDigestValue !== delivery.receipt.copyDigest) {
      throw new Error('实收回执对应的正文与当前 R1 交付正文不一致：错误正文不得结案')
    }
    receivedAt = delivery.receipt.acknowledgedAt
  } else {
    if (!delivery.correction) throw new Error('没有档案员出具的更正凭据，不能凭更正凭据结案')
    const correction = delivery.correction
    copyDigestValue = await copyDigest(delivery.copy)
    if (copyDigestValue !== correction.copyDigest || correction.correctedReceivedAt !== correction.receipt.acknowledgedAt) {
      throw new Error('更正凭据与当前交付正文或真实回执不一致，不能结案')
    }
    if (delivery.receipt && (delivery.receipt.acknowledgedAt !== correction.receipt.acknowledgedAt ||
      delivery.receipt.copyDigest !== correction.receipt.copyDigest)) {
      throw new Error('更正凭据与本档实收回执冲突，不能结案')
    }
    receivedAt = correction.correctedReceivedAt
    correctionId = correction.correctionId
  }

  const confirmation: ArchiveConfirmation = {
    archivedAt: at,
    reference,
    copyDigest: copyDigestValue,
    receivedAt,
    basis: choice.basis,
    ...(correctionId ? { correctionId } : {}),
    ...(choice.actor?.trim() ? { actor: text(choice.actor, '归档人', 60) } : {}),
  }
  delivery.archive = confirmation
  delivery.archivedAt = at
  delivery.acknowledgedAt = receivedAt
  addLedger(
    delivery,
    'archive-confirmed',
    `归档结案：最终采用${archiveBasisLabels[choice.basis]}，确认收到时间 ${receivedAt}，正文核对码 ${copyDigestValue.slice(0, 16)}`,
    at,
  )
  return confirmation
}

/**
 * 旧版同步归档入口：按已有凭据自动推断依据（更正凭据 → 实收回执 → 手工登记）。
 * 新界面应使用显式选择依据的 closeArchive。
 */
export function archiveCopy(docket: Docket, reference: string, date: string): ArchiveConfirmation {
  const delivery = findDelivery(docket, reference)
  if (delivery.archive) return delivery.archive
  const at = timestamp(date)
  let basis: ArchiveBasis
  if (delivery.correction) basis = 'correction'
  else if (delivery.receipt) basis = 'receipt'
  else if (delivery.manual || delivery.acknowledgedAt) basis = 'manual'
  else throw new Error('请先登记手工收件时间或核对收件回执')
  const copyDigestValue = basis === 'receipt'
    ? delivery.receipt?.copyDigest ?? ''
    : basis === 'correction'
      ? delivery.correction?.copyDigest ?? ''
      : ''
  const receivedAt = basis === 'correction'
    ? delivery.correction?.correctedReceivedAt ?? delivery.acknowledgedAt ?? at
    : basis === 'receipt'
      ? delivery.receipt?.acknowledgedAt ?? delivery.acknowledgedAt ?? at
      : delivery.manual?.at ?? delivery.acknowledgedAt ?? at
  const confirmation: ArchiveConfirmation = {
    archivedAt: at,
    reference,
    copyDigest: copyDigestValue,
    receivedAt,
    basis,
    ...(basis === 'correction' && delivery.correction ? { correctionId: delivery.correction.correctionId } : {}),
  }
  delivery.archive = confirmation
  delivery.archivedAt = at
  delivery.acknowledgedAt = receivedAt
  if (!delivery.ledger?.some(entry => entry.type === 'archive-confirmed')) {
    addLedger(delivery, 'archive-confirmed', `归档结案（兼容入口）：采用${archiveBasisLabels[basis]}，确认收到时间 ${receivedAt}`, at)
  }
  return confirmation
}

export function reconciliation(delivery: Delivery): Reconciliation {
  // 跨账号载入更正凭据时，本档可能没有原始手工登记；更正凭据中记载的 manualAt 同样可用于对照。
  const manualAt = delivery.manual?.at ?? delivery.correction?.manualAt ?? null
  const receiptAt = delivery.receipt?.acknowledgedAt ?? null
  const correctedAt = delivery.correction?.correctedReceivedAt ?? null
  const deadlineAt = delivery.manual?.deadlineAt ?? null
  let ordering: Reconciliation['ordering'] = 'unknown'
  if (manualAt && receiptAt) {
    if (manualAt > receiptAt) ordering = 'manual-later'
    else if (manualAt < receiptAt) ordering = 'manual-earlier'
    else ordering = 'equal'
  }
  const suggestedBasis: ArchiveBasis = delivery.correction ? 'correction' : delivery.receipt ? 'receipt' : 'manual'
  return { manualAt, receiptAt, correctedAt, deadlineAt, ordering, suggestedBasis }
}

export function buildArchiveRecord(delivery: Delivery, exportedAt: string = new Date().toISOString()): ArchiveRecord {
  if (!delivery.archive) throw new Error('该交付件尚未归档结案，没有归档核对单')
  return {
    kind: 'archive-record',
    exportedAt: timestamp(exportedAt),
    confirmation: { ...delivery.archive },
    copy: {
      reference: delivery.copy.reference,
      documentId: delivery.copy.documentId,
      revision: delivery.copy.revision,
      counterparty: delivery.copy.counterparty,
      issuedAt: delivery.copy.issuedAt,
    },
    ...(delivery.receipt ? { receipt: { ...delivery.receipt } } : {}),
    manualAt: delivery.manual?.at ?? null,
  }
}

function replyFields(copy: Copy, sectionId: unknown, replacement: unknown) {
  const id = editionId(sectionId, '回传段落')
  if (!copy.sections.some(section => section.id === id)) throw new Error('签发件里没有这个段落')
  return { sectionId: id, replacement: text(replacement, '拟改正文', 2000) }
}

export async function makeReturnedEdit(copy: Copy, sectionId: string, replacement: string): Promise<ReturnedEdit> {
  const fields = replyFields(copy, sectionId, replacement)
  return { reference: copy.reference, copyDigest: await copyDigest(copy), ...fields }
}

export async function verifyReturnedEdit(input: string, copy: Copy): Promise<ReturnedEdit> {
  const raw = parseDocument(input, '修订回传')
  const digest = await copyDigest(copy)
  if (raw.reference !== copy.reference || raw.copyDigest !== digest) throw new Error('修订回传与选中的签发件不匹配')
  return { reference: copy.reference, copyDigest: digest, ...replyFields(copy, raw.sectionId, raw.replacement) }
}

export function saveReturnedEdit(docket: Docket, edit: ReturnedEdit) {
  findDelivery(docket, edit.reference)
  const same = docket.replies.some(({ edit: known }) =>
    known.reference === edit.reference && known.sectionId === edit.sectionId && known.replacement === edit.replacement,
  )
  if (!same) docket.replies.push({ edit, nextReference: null })
}

export function createRevisedPacket(docket: Docket, edit: ReturnedEdit, version: string): string {
  const candidate = docket.replies.find(item => item.edit.reference === edit.reference &&
    item.edit.sectionId === edit.sectionId && item.edit.replacement === edit.replacement)
  if (!candidate) throw new Error('请先登记修订回传')
  if (candidate.nextReference) return candidate.nextReference
  const original = docket.reviews.find(item => packetKey(item.packet) === edit.reference)
  if (!original || original.state !== '已签发') throw new Error('签发原件无法找到')
  const packet: Packet = {
    ...original.packet,
    revision: editionId(version, '后续材料版本'),
    sections: original.packet.sections.map(section => section.id === edit.sectionId && section.scope === '对方可阅'
      ? { ...section, text: edit.replacement }
      : section),
  }
  register(docket, packet)
  const key = packetKey(packet)
  candidate.nextReference = key
  return key
}

export function registerDispatch(docket: Docket, id: string, references: string[], date: string) {
  id = editionId(id, '交接批号')
  if (!references.length || references.length > 20) throw new Error('请选择 1 至 20 份签发件')
  if (docket.dispatches.some(item => item.id === id)) throw new Error('交接批号已经存在，请打开原批次')
  const copies = [...new Set(references)].map(reference => findDelivery(docket, reference).copy)
  const recipient = copies[0].counterparty
  if (copies.some(copy => copy.counterparty !== recipient)) throw new Error('请将不同交付对象分开交接')
  const encoded = JSON.stringify({ batch: id, recipient, copies }, null, 2)
  readDispatchFile(encoded)
  docket.dispatches.push({ id, recipient, references: copies.map(copy => copy.reference), createdAt: date })
}

export function downloadDispatch(docket: Docket, id: string) {
  const dispatch = docket.dispatches.find(item => item.id === id)
  if (!dispatch) throw new Error('交接批次不存在')
  const copies = dispatch.references.map(reference => findDelivery(docket, reference).copy)
  downloadJson({ batch: dispatch.id, recipient: dispatch.recipient, copies }, `${dispatch.id}-dispatch.json`)
}

type DispatchFile = { batch: string; recipient: string; copies: Copy[] }

export function readDispatchFile(input: string): DispatchFile {
  const raw = parseDocument(input, '合同交接包', 2 * 1024 * 1024)
  const batch = editionId(raw.batch, '交接批号')
  const recipient = text(raw.recipient, '交付对象', 120)
  if (!Array.isArray(raw.copies) || !raw.copies.length || raw.copies.length > 20) throw new Error('交接包需要包含 1 至 20 份签发件')
  const copies = raw.copies.map(value => readCopy(JSON.stringify(value)))
  if (new Set(copies.map(copy => copy.reference)).size !== copies.length || copies.some(copy => copy.counterparty !== recipient)) {
    throw new Error('交接包内的签发件重复或交付对象不一致')
  }
  return { batch, recipient, copies }
}

export function downloadJson(value: unknown, filename: string) {
  const body = JSON.stringify(value, null, 2)
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }))
  const anchor = document.createElement('a')
  anchor.download = filename
  anchor.href = url
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function downloadCopy(copy: Copy) {
  downloadJson(copy, `${copy.documentId}-${copy.revision}.json`)
}

// ────────────────────────────────────────────────────────
// 语义化别名：同一套凭据状态机，方便其他入口/测试按业务语言调用
// ────────────────────────────────────────────────────────
export const registerManualReceipt = registerManual
export const recordManualRegistration = registerManual
export const registerManualTime = registerManual
export const recordVerifiedReceiptFile = recordVerifiedReceipt
export const createCorrectionCredential = issueCorrection
export const issueReceiptCorrection = issueCorrection
export const verifyCorrection = verifyCorrectionFile
export const importCorrectionCredential = applyCorrection
export const confirmArchive = closeArchive
export const reconcileCredentials = reconciliation
export const getCredentialReconciliation = reconciliation
