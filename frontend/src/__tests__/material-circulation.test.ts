// @vitest-environment jsdom
/**
 * 合同材料流转 —— 手工登记时间与实际回执并存、更正凭据、归档结案与冲突防护测试。
 *
 * 对应试办剧本：
 *   R1 的手工登记时间晚于接班截止；真实回执证明收件早于截止；
 *   路线 A：补交真回执 → 原档凭真件结案 → 档案员随后出更正凭据；
 *   路线 B：档案员先用真回执出更正凭据 → 接班人凭更正凭据结案；
 *   两个账号分别用“编号相同但正文错误”的回执和真实 R1 试办，错误正文不得结案；
 *   结案后重复办理只能核对同一已办档案，不得产生冲突的实收时间或外泄经办附注。
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { webcrypto } from 'node:crypto'
import {
  applyCorrection, applyHandover, buildArchiveRecord, buildManualHandover, closeArchive,
  copyDigest, issue, issueCorrection, loadDocket, register, registerManual, recordReceipt,
  recordVerifiedReceipt, reconciliation, readCopy, samplePacket, saveDocket, updateDocket,
  verifyCorrectionFile, verifyHandoverRecord, verifyReceipt,
} from '@/domain/material-circulation'
import type { Copy, CorrectionCredential, Docket, Receipt } from '@/domain/material-circulation'

beforeAll(() => {
  if (!globalThis.crypto?.subtle) Object.assign(globalThis, { crypto: webcrypto })
})

const KEY = 'HT-041/R1'
const ISSUED_AT = '2026-12-11T04:00:00.000Z'   // R1 首次实际出件时间（对外核回锚点）
const DEADLINE = '2026-12-11T06:00:00.000Z'     // 接班截止
const MANUAL_LATE = '2026-12-11T07:30:00.000Z'  // 经办先交班手工记下的时间（晚于截止）
const ACTUAL_EARLY = '2026-12-11T04:40:00.000Z' // 收件人真实回执证明的收件时间（早于截止）
const ARCHIVE_AT = '2026-12-11T08:05:00.000Z'
const CORRECTION_AT = '2026-12-11T08:10:00.000Z'
const SECRET_NOTE = '经办内部附注-备用验收人秘密安排-XYZ'
const INTERNAL_TEXT = '经办律师另行确认备用验收人'

class MemoryStorage implements Storage {
  private map = new Map<string, string>()
  get length(): number { return this.map.size }
  clear(): void { this.map.clear() }
  getItem(key: string): string | null { return this.map.has(key) ? this.map.get(key) ?? null : null }
  key(index: number): string | null { return [...this.map.keys()][index] ?? null }
  removeItem(key: string): void { this.map.delete(key) }
  setItem(key: string, value: string): void { this.map.set(key, value) }
}

function freshDocket(): Docket {
  const docket: Docket = { reviews: [], deliveries: [], replies: [], dispatches: [] }
  register(docket, structuredClone(samplePacket))
  issue(docket, KEY, ISSUED_AT)
  return docket
}

function realCopy(docket: Docket = freshDocket()): Copy {
  return docket.deliveries[0].copy
}

async function receiptJsonFor(copy: Copy, acknowledgedAt: string): Promise<string> {
  return JSON.stringify({
    reference: copy.reference,
    copyDigest: await copyDigest(copy),
    acknowledgedAt,
    generatedAt: acknowledgedAt,
  })
}

async function verifiedReceipt(copy: Copy, at: string): Promise<Receipt> {
  return verifyReceipt(await receiptJsonFor(copy, at), copy)
}

/** 编号同为 HT-041/R1、但可阅正文被换掉的错误副本。 */
function wrongBodyCopy(real: Copy): Copy {
  return {
    ...real,
    sections: [{ id: 'delivery', text: '错误正文：验收改为周六 09 时交接（编号仍为 HT-041/R1）', format: '重点', scope: '对方可阅' }],
  }
}

describe('手工登记与实收回执分别留存（原缺陷回归）', () => {
  it('手工登记时间独立保存，载入真实回执后不被覆盖', async () => {
    const docket = freshDocket()
    registerManual(docket, KEY, MANUAL_LATE, { note: SECRET_NOTE, deadlineAt: DEADLINE })
    const receipt = await verifiedReceipt(realCopy(docket), ACTUAL_EARLY)
    recordReceipt(docket, receipt)

    const delivery = docket.deliveries[0]
    expect(delivery.manual).toBeDefined()
    expect(delivery.manual?.at).toBe(MANUAL_LATE)
    expect(delivery.manual?.note).toBe(SECRET_NOTE)
    expect(delivery.manual?.deadlineAt).toBe(DEADLINE)
    expect(delivery.receipt?.acknowledgedAt).toBe(ACTUAL_EARLY)
    expect(delivery.receipt?.copyDigest).toBe(await copyDigest(delivery.copy))
    // 两笔凭据各自可被说明，且手工时间仍在台账中。
    expect(JSON.stringify(docket)).toContain(MANUAL_LATE)
    expect(JSON.stringify(docket)).toContain(ACTUAL_EARLY)
  })

  it('重复手工登记同一时间幂等；不同时间不得覆盖原手工记录', () => {
    const docket = freshDocket()
    registerManual(docket, KEY, MANUAL_LATE, { note: SECRET_NOTE })
    expect(() => registerManual(docket, KEY, '2026-12-11T08:00:00.000Z')).toThrow(/不能覆盖/)
    expect(docket.deliveries[0].manual?.at).toBe(MANUAL_LATE)
    expect(() => registerManual(docket, KEY, MANUAL_LATE, { note: SECRET_NOTE })).not.toThrow()
  })

  it('同一回执重复登记幂等；冲突的第二个实收时间被拒绝', async () => {
    const docket = freshDocket()
    const first = await verifiedReceipt(realCopy(docket), ACTUAL_EARLY)
    recordReceipt(docket, first)
    expect(() => recordReceipt(docket, first)).not.toThrow()
    const conflict = await verifiedReceipt(realCopy(docket), '2026-12-11T05:00:00.000Z')
    expect(() => recordReceipt(docket, conflict)).toThrow(/冲突/)
    expect(docket.deliveries[0].receipt?.acknowledgedAt).toBe(ACTUAL_EARLY)
  })

  it('reconciliation 正确识别“手工晚于实收、晚于截止”的情形并建议实收依据', async () => {
    const docket = freshDocket()
    registerManual(docket, KEY, MANUAL_LATE, { deadlineAt: DEADLINE })
    recordReceipt(docket, await verifiedReceipt(realCopy(docket), ACTUAL_EARLY))
    const recon = reconciliation(docket.deliveries[0])
    expect(recon.ordering).toBe('manual-later')
    expect(recon.manualAt).toBe(MANUAL_LATE)
    expect(recon.receiptAt).toBe(ACTUAL_EARLY)
    expect(recon.deadlineAt).toBe(DEADLINE)
    expect(recon.suggestedBasis).toBe('receipt')
  })
})

describe('错误正文但编号相同的回执（两个账号试办攻击）', () => {
  it('错误正文副本生成的回执无法通过对真实 R1 的核对', async () => {
    const real = realCopy()
    const wrong = wrongBodyCopy(real)
    expect(wrong.reference).toBe(KEY) // 编号相同
    expect(await copyDigest(wrong)).not.toBe(await copyDigest(real))
    const wrongReceiptJson = await receiptJsonFor(wrong, ACTUAL_EARLY)
    await expect(verifyReceipt(wrongReceiptJson, real)).rejects.toThrow(/不匹配/)
  })

  it('纵深校验拒绝把错误摘要登记进真实 R1 档案，且不能以实收依据结案', async () => {
    const accountA = new MemoryStorage()
    const docket = freshDocket()
    saveDocket(accountA, docket)
    registerManual(docket, KEY, MANUAL_LATE, { deadlineAt: DEADLINE })

    const wrong = wrongBodyCopy(docket.deliveries[0].copy)
    const wrongReceipt = await verifyReceipt(await receiptJsonFor(wrong, ACTUAL_EARLY), wrong)
    // 即便错误回执对象被构造出来，登记时重新计算真实正文摘要也会失败。
    await expect(recordVerifiedReceipt(docket, wrongReceipt)).rejects.toThrow(/不匹配|不得结案/)
    expect(docket.deliveries[0].receipt).toBeUndefined()

    // 强行塞入错误摘要后，结案校验仍然拦截。
    docket.deliveries[0].receipt = wrongReceipt
    await expect(closeArchive(docket, KEY, { basis: 'receipt', at: ARCHIVE_AT })).rejects.toThrow(/不一致|不得结案/)
    expect(docket.deliveries[0].archive).toBeNull()
  })

  it('两个独立账号：错误正文账号不能结案；真实 R1 账号可以完成', async () => {
    // 账号 A：错误正文回执
    const accountA = new MemoryStorage()
    const docketA = freshDocket()
    registerManual(docketA, KEY, MANUAL_LATE, { deadlineAt: DEADLINE })
    saveDocket(accountA, docketA)
    const wrong = wrongBodyCopy(docketA.deliveries[0].copy)
    const wrongReceipt = await verifyReceipt(await receiptJsonFor(wrong, ACTUAL_EARLY), wrong)
    await expect(recordVerifiedReceipt(docketA, wrongReceipt)).rejects.toThrow(/不匹配|不得结案/)
    expect(docketA.deliveries[0].receipt).toBeUndefined()
    saveDocket(accountA, docketA)
    // 走持久化链路确认 A 档没有回执、没有结案。
    const loadedA = loadDocket(accountA)
    expect(loadedA.deliveries[0].receipt).toBeUndefined()
    expect(loadedA.deliveries[0].archive).toBeNull()

    // 账号 B：真实收到的 R1 回执
    const accountB = new MemoryStorage()
    const docketB = freshDocket()
    registerManual(docketB, KEY, MANUAL_LATE, { note: SECRET_NOTE, deadlineAt: DEADLINE })
    const realReceipt = await verifiedReceipt(docketB.deliveries[0].copy, ACTUAL_EARLY)
    await recordVerifiedReceipt(docketB, realReceipt)
    const confirmation = await closeArchive(docketB, KEY, { basis: 'receipt', at: ARCHIVE_AT, actor: '档案员' })
    saveDocket(accountB, docketB)
    expect(confirmation.basis).toBe('receipt')
    expect(confirmation.receivedAt).toBe(ACTUAL_EARLY)
    expect(confirmation.copyDigest).toBe(realReceipt.copyDigest)
    const reloadedB = loadDocket(accountB)
    expect(reloadedB.deliveries[0].archive?.receivedAt).toBe(ACTUAL_EARLY)
  })
})

describe('路线 A：先凭真件在原档结案，档案员随后出更正凭据', () => {
  it('全流程可持久化、可重开核对，且更正凭据不带经办附注', async () => {
    const storage = new MemoryStorage()
    const docket = freshDocket()
    saveDocket(storage, docket)

    // 1) 经办先手工登记晚于截止的时间，并把带手工时间的交接材料交给档案员。
    updateDocket(storage, cur => registerManual(cur, KEY, MANUAL_LATE, { note: SECRET_NOTE, deadlineAt: DEADLINE }))
    const handover = await buildManualHandover(loadDocket(storage), KEY, '2026-12-11T07:35:00.000Z')
    const verifiedHandover = await verifyHandoverRecord(JSON.stringify(handover), loadDocket(storage).deliveries[0].copy)
    expect(verifiedHandover.manual.at).toBe(MANUAL_LATE)
    expect(verifiedHandover.manual.note).toBe(SECRET_NOTE)

    // 2) 真实回执随后证明收件早于截止，载入后手工时间仍在。
    const afterReceipt = loadDocket(storage)
    const receipt = await verifiedReceipt(afterReceipt.deliveries[0].copy, ACTUAL_EARLY)
    await recordVerifiedReceipt(afterReceipt, receipt)
    saveDocket(storage, afterReceipt)
    expect(loadDocket(storage).deliveries[0].manual?.at).toBe(MANUAL_LATE)

    // 3) 接班人把早于截止的实收凭据作为原交接补交，先在原档凭真件结案。
    const beforeCorrection = loadDocket(storage)
    const confirmation = await closeArchive(beforeCorrection, KEY, { basis: 'receipt', at: ARCHIVE_AT, actor: '接班人' })
    saveDocket(storage, beforeCorrection)
    expect(confirmation.receivedAt).toBe(ACTUAL_EARLY)
    expect(confirmation.basis).toBe('receipt')

    // 4) 档案员随后出具更正凭据。
    const archived = loadDocket(storage)
    const correction = issueCorrection(archived, KEY, { at: CORRECTION_AT, issuedBy: '档案员', reason: '按真实回执更正晚于截止的手工时间' })
    saveDocket(storage, archived)
    expect(correction.manualAt).toBe(MANUAL_LATE)
    expect(correction.correctedReceivedAt).toBe(ACTUAL_EARLY)
    expect(correction.kind).toBe('receipt-correction')

    // 更正实件不得带出经办附注或仅供经办正文。
    const correctionText = JSON.stringify(correction)
    expect(correctionText).not.toContain(SECRET_NOTE)
    expect(correctionText).not.toContain(INTERNAL_TEXT)
    // 更正凭据文件可被独立校验入口逻辑重新核对。
    const roundTripped = await verifyCorrectionFile(correctionText, loadDocket(storage).deliveries[0].copy)
    expect(roundTripped.correctionId).toBe(correction.correctionId)
    expect(roundTripped.correctedReceivedAt).toBe(ACTUAL_EARLY)

    // 5) 离开档案后回来：能看出采用的是实收回执 + 更正凭据。
    const reopened = loadDocket(storage)
    const delivery = reopened.deliveries[0]
    expect(delivery.archive).toBeDefined()
    expect(delivery.archive?.basis).toBe('receipt')
    expect(delivery.archive?.receivedAt).toBe(ACTUAL_EARLY)
    expect(delivery.correction?.correctionId).toBe(correction.correctionId)
    expect(delivery.manual?.at).toBe(MANUAL_LATE)
    expect(delivery.ledger?.map(e => e.type)).toEqual(expect.arrayContaining([
      'manual-registered', 'receipt-recorded', 'archive-confirmed', 'correction-issued',
    ]))

    // 6) 再有人凭首次材料试办同次归档：只能核对同一已办档案，不产生新时间。
    const reclose = await closeArchive(reopened, KEY, { basis: 'manual', at: '2026-12-11T09:00:00.000Z' })
    expect(reclose.archivedAt).toBe(ARCHIVE_AT)
    expect(reclose.receivedAt).toBe(ACTUAL_EARLY)
    expect(loadDocket(storage).deliveries[0].archive?.archivedAt).toBe(ARCHIVE_AT)

    // 7) 已结案后不得再登记冲突实收时间；更正凭据重复出具返回同一份。
    const conflicting = await verifiedReceipt(delivery.copy, '2026-12-11T05:10:00.000Z')
    expect(() => recordReceipt(reopened, conflicting)).toThrow(/归档/)
    const againCorrection = issueCorrection(loadDocket(storage), KEY, { at: CORRECTION_AT, issuedBy: '档案员' })
    expect(againCorrection.correctionId).toBe(correction.correctionId)

    // 8) 归档核对单同样不含经办附注。
    const record = buildArchiveRecord(loadDocket(storage).deliveries[0])
    expect(JSON.stringify(record)).not.toContain(SECRET_NOTE)
    expect(record.confirmation.receivedAt).toBe(ACTUAL_EARLY)
  })
})

describe('路线 B：档案员先发更正凭据，接班人凭它归档结案（跨账号文件交接）', () => {
  it('更正凭据可在结案前出具、跨账号校验载入并驱动结案', async () => {
    // 档案员账号：原档已有手工时间与真回执。
    const archivistStore = new MemoryStorage()
    const archivistDocket = freshDocket()
    registerManual(archivistDocket, KEY, MANUAL_LATE, { note: SECRET_NOTE, deadlineAt: DEADLINE })
    const receipt = await verifiedReceipt(archivistDocket.deliveries[0].copy, ACTUAL_EARLY)
    recordReceipt(archivistDocket, receipt)
    const correction = issueCorrection(archivistDocket, KEY, { at: CORRECTION_AT, issuedBy: '档案员' })
    const correctionFile = JSON.stringify(correction)
    saveDocket(archivistStore, archivistDocket)

    // 接班人账号：只有同一份首次 R1 签发件（重新打开交接详情），尚未载入回执。
    const successorStore = new MemoryStorage()
    const successorDocket = freshDocket()
    saveDocket(successorStore, successorDocket)
    expect(successorDocket.deliveries[0].receipt).toBeUndefined()

    const verified = await verifyCorrectionFile(correctionFile, successorDocket.deliveries[0].copy)
    const imported: CorrectionCredential = applyCorrection(successorDocket, verified)
    expect(imported.correctionId).toBe(correction.correctionId)
    // 更正凭据内嵌的已核对回执被补登，且时间唯一。
    expect(successorDocket.deliveries[0].receipt?.acknowledgedAt).toBe(ACTUAL_EARLY)
    // 更正凭据记载的手工时间可用于对照。
    expect(reconciliation(successorDocket.deliveries[0]).ordering).toBe('manual-later')

    const confirmation = await closeArchive(successorDocket, KEY, {
      basis: 'correction', at: ARCHIVE_AT, actor: '接班人',
    })
    expect(confirmation.basis).toBe('correction')
    expect(confirmation.correctionId).toBe(correction.correctionId)
    expect(confirmation.receivedAt).toBe(ACTUAL_EARLY)
    expect(confirmation.copyDigest).toBe(correction.copyDigest)
    saveDocket(successorStore, successorDocket)

    const reopened = loadDocket(successorStore)
    expect(reopened.deliveries[0].archive?.basis).toBe('correction')
    expect(reopened.deliveries[0].archive?.correctionId).toBe(correction.correctionId)

    // 冲突的第二份更正凭据不得载入。
    const hostile: CorrectionCredential = {
      ...correction,
      correctionId: 'CORR-CONFLICT',
      correctedReceivedAt: '2026-12-11T05:59:00.000Z',
      receipt: { ...correction.receipt, acknowledgedAt: '2026-12-11T05:59:00.000Z' },
    }
    expect(() => applyCorrection(successorDocket, hostile)).toThrow(/冲突/)
  })

  it('没有真实回执时不允许出具更正凭据', () => {
    const docket = freshDocket()
    registerManual(docket, KEY, MANUAL_LATE)
    expect(() => issueCorrection(docket, KEY, { at: CORRECTION_AT })).toThrow(/真回执|真实回执/)
  })
})

describe('手工交接材料', () => {
  it('交接材料可导出、校验并载入另一档，且携带手工时间与附注', async () => {
    const source = freshDocket()
    registerManual(source, KEY, MANUAL_LATE, { note: SECRET_NOTE, deadlineAt: DEADLINE })
    const handover = await buildManualHandover(source, KEY)
    const file = JSON.stringify(handover)

    const target = freshDocket()
    const verified = await verifyHandoverRecord(file, target.deliveries[0].copy)
    applyHandover(target, verified)
    expect(target.deliveries[0].manual?.at).toBe(MANUAL_LATE)
    expect(target.deliveries[0].manual?.note).toBe(SECRET_NOTE)

    // 不同手工时间的交接材料不得覆盖目标档已有登记。
    const other = { ...handover, manual: { ...handover.manual, at: '2026-12-11T09:00:00.000Z' } }
    expect(() => applyHandover(target, other)).toThrow(/覆盖/)
  })
})

describe('存储迁移与阅览范围', () => {
  it('旧版单时间记录迁移为手工登记；旧归档补结案留痕', () => {
    const storage = new MemoryStorage()
    const copy = freshDocket().deliveries[0].copy
    storage.setItem('contract-review-desk:circulation:v1', JSON.stringify({
      reviews: [],
      deliveries: [{ copy, acknowledgedAt: MANUAL_LATE, archivedAt: null }],
      replies: [],
      dispatches: [],
    }))
    const migrated = loadDocket(storage)
    expect(migrated.deliveries[0].manual?.at).toBe(MANUAL_LATE)
    expect(migrated.deliveries[0].archive).toBeNull()

    storage.setItem('contract-review-desk:circulation:v1', JSON.stringify({
      reviews: [],
      deliveries: [{ copy, acknowledgedAt: ACTUAL_EARLY, archivedAt: ARCHIVE_AT, receipt: { reference: KEY, copyDigest: 'x'.repeat(64), acknowledgedAt: ACTUAL_EARLY } }],
      replies: [],
      dispatches: [],
    }))
    const archived = loadDocket(storage)
    expect(archived.deliveries[0].archive?.basis).toBe('receipt')
    expect(archived.deliveries[0].archive?.receivedAt).toBe(ACTUAL_EARLY)
  })

  it('交付副本只含对方可阅段落；readCopy 拒绝混入仅供经办段落的文件', () => {
    const docket = freshDocket()
    const copy = docket.deliveries[0].copy
    expect(copy.sections.every(s => s.scope === '对方可阅')).toBe(true)
    expect(JSON.stringify(copy)).not.toContain(INTERNAL_TEXT)
    const leaked = JSON.stringify({ ...copy, sections: [...copy.sections, { id: 'secret', text: INTERNAL_TEXT, format: '正文', scope: '仅供经办' }] })
    expect(() => readCopy(leaked)).toThrow(/交付件/)
  })
})
