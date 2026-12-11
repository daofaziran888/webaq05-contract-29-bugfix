<template>
  <section class="page circulation">
    <div class="page-head"><h2>合同材料流转</h2></div>
    <section class="desk-panel" aria-labelledby="intake-title">
      <h3 id="intake-title">收件登记</h3>
      <div class="desk-actions">
        <button class="btn" type="button" @click="input = JSON.stringify(samplePacket, null, 2)">填入示例材料（HT-041/R1）</button>
        <label>从文件选择 <input type="file" accept="application/json,.json" @change="chooseFile" /></label>
      </div>
      <label class="desk-field">材料 JSON
        <textarea v-model="input" rows="5" spellcheck="false" />
      </label>
      <button class="btn primary" type="button" @click="receive">登记材料</button>
    </section>

    <p v-if="message" class="desk-feedback" role="status" data-testid="desk-message">{{ message }}</p>
    <section class="desk-panel" aria-labelledby="review-title">
      <h3 id="review-title">审阅记录</h3>
      <label v-if="docket.reviews.length" class="desk-field">合同与版本
        <select v-model="reviewKey" data-testid="review-select" @change="reason = ''">
          <option value="">请选择材料</option>
          <option v-for="review in docket.reviews" :key="packetKey(review.packet)" :value="packetKey(review.packet)">
            {{ packetKey(review.packet) }} · {{ review.state }}
          </option>
        </select>
      </label>
      <p v-else>还没有登记的材料。</p>
      <template v-if="current">
        <p>交付对象 {{ current.packet.counterparty }}</p>
        <div class="desk-columns">
          <section aria-label="经办原件">
            <h4>经办原件</h4>
            <ContractSections :sections="current.packet.sections" show-scope />
          </section>
          <section aria-label="交付预览">
            <h4>交付预览（仅对方可阅段落）</h4>
            <ContractSections v-if="visibleSections.length" :sections="visibleSections" />
            <p v-else>没有可交付正文。</p>
          </section>
        </div>
        <template v-if="current.state === '待审阅'">
          <label class="desk-field">首次出件时间（对外核回锚点，签发后不再改变）
            <input v-model="issueTime" type="datetime-local" step="1" data-testid="issue-time-input" />
          </label>
          <div class="desk-actions">
            <button class="btn primary" type="button" data-testid="issue-btn" @click="issueCurrent">签发给交付对象</button>
            <label class="desk-field inline">退回原因 <input v-model="reason" maxlength="1000" /></label>
            <button class="btn" type="button" @click="returnCurrent">退回材料</button>
          </div>
        </template>
        <p v-else-if="current.reason">退回原因 {{ current.reason }}</p>
      </template>
    </section>

    <section class="desk-panel" aria-labelledby="delivery-title">
      <h3 id="delivery-title">签发和归档</h3>
      <RouterLink to="/delivery-reader">打开交付件查验页（收件人独立入口）</RouterLink>
      <label v-if="docket.deliveries.length" class="desk-field">签发编号 / 交接详情
        <select v-model="deliveryKey" data-testid="delivery-select">
          <option value="">请选择签发件</option>
          <option v-for="item in docket.deliveries" :key="item.copy.reference" :value="item.copy.reference">
            {{ item.copy.reference }} · {{ item.copy.counterparty }}
          </option>
        </select>
      </label>
      <p v-else>还没有签发件。</p>

      <article v-if="delivery" class="delivery-record" aria-label="交付件凭据与归档" data-testid="delivery-record">
        <header class="delivery-head">
          <p class="delivery-title"><strong data-testid="delivery-reference">{{ delivery.copy.reference }}</strong> · {{ delivery.copy.counterparty }}</p>
          <p class="delivery-meta">首次出件时间：<time data-testid="issued-at">{{ formatDateTime(delivery.copy.issuedAt) }}</time>
            <small>{{ delivery.copy.issuedAt }}</small>
          </p>
          <p class="delivery-meta">交付正文核对码 SHA-256：<code data-testid="copy-digest">{{ copyFingerprint || '计算中…' }}</code></p>
          <ContractSections :sections="delivery.copy.sections" />
        </header>

        <div class="credential-grid">
          <!-- ① 手工登记凭据（永不被回执覆盖） -->
          <section class="cred-card" :class="{ 'is-set': !!delivery.manual }" data-testid="manual-credential" aria-labelledby="manual-title">
            <h4 id="manual-title">① 手工登记凭据 · 经办交班</h4>
            <template v-if="delivery.manual">
              <dl class="cred-fields">
                <dt>手工记下的收到时间</dt>
                <dd data-testid="manual-time">{{ formatDateTime(delivery.manual.at) }} <small>{{ delivery.manual.at }}</small></dd>
                <dt>登记入台时间</dt>
                <dd>{{ formatDateTime(delivery.manual.recordedAt) }}</dd>
                <dt>接班截止时间</dt>
                <dd data-testid="deadline-time">{{ delivery.manual.deadlineAt ? `${formatDateTime(delivery.manual.deadlineAt)}（${delivery.manual.deadlineAt}）` : '未填写' }}</dd>
                <dt>交班附注（经办内部，不随交付件/更正凭据对外交出）</dt>
                <dd class="manual-note" data-testid="manual-note">{{ delivery.manual.note || '（无附注）' }}</dd>
              </dl>
              <p class="cred-state ok" data-testid="manual-preserved">✓ 手工登记已作为独立凭据留存，载入真实回执不会覆盖或擦除它。</p>
              <button class="btn" type="button" data-testid="manual-handover-download" @click="exportManualHandover">下载带手工时间的交接材料</button>
            </template>
            <template v-else>
              <label class="desk-field">手工记下的收到时间
                <input v-model="manualTime" type="datetime-local" step="1" data-testid="manual-time-input" />
              </label>
              <label class="desk-field">接班截止时间（可选，用于说明是否赶在截止前）
                <input v-model="deadlineTime" type="datetime-local" step="1" data-testid="deadline-input" />
              </label>
              <label class="desk-field">交班附注（仅内部留存）
                <input v-model="manualNote" maxlength="1000" placeholder="例如：为先交班手工记下 R1 收到时间" data-testid="manual-note-input" />
              </label>
              <button class="btn primary" type="button" data-testid="manual-register-btn" @click="submitManual">手工登记收件回执</button>
            </template>
            <label class="file-line">载入经办交来的手工交接材料
              <input type="file" accept="application/json,.json" data-testid="handover-file-input" @change="readHandoverFile" />
            </label>
          </section>

          <!-- ② 收件人实收回执（文件核对，正文摘要绑定） -->
          <section class="cred-card" :class="{ 'is-set': !!delivery.receipt }" data-testid="receipt-credential" aria-labelledby="receipt-title">
            <h4 id="receipt-title">② 收件人实收回执 · 文件核对</h4>
            <template v-if="delivery.receipt">
              <dl class="cred-fields">
                <dt>回执证明的实际收到时间</dt>
                <dd data-testid="receipt-time">{{ formatDateTime(delivery.receipt.acknowledgedAt) }} <small>{{ delivery.receipt.acknowledgedAt }}</small></dd>
                <dt>回执绑定的正文核对码</dt>
                <dd><code data-testid="receipt-digest">{{ delivery.receipt.copyDigest }}</code></dd>
                <dt>核对结论</dt>
                <dd class="ok" data-testid="receipt-verified">✓ 回执与当前 R1 交付正文一致（文件已核对）</dd>
              </dl>
            </template>
            <p v-else class="cred-state" data-testid="receipt-missing">尚未载入核对通过的回执。请收件人在“交付件查验”打开同一 R1 副本并生成回执。</p>
            <label class="file-line">核对收件回执文件
              <input type="file" accept="application/json,.json" data-testid="receipt-file-input" :disabled="!!delivery.archive" @change="checkReceiptFile" />
            </label>
            <RouterLink class="link" to="/delivery-reader">去独立查验入口生成 / 核对回执 →</RouterLink>
          </section>

          <!-- ③ 档案员更正凭据 -->
          <section class="cred-card" :class="{ 'is-set': !!delivery.correction }" data-testid="correction-credential" aria-labelledby="correction-title">
            <h4 id="correction-title">③ 档案员更正凭据 · 真回执更正时间</h4>
            <template v-if="delivery.correction">
              <dl class="cred-fields">
                <dt>更正凭据编号</dt>
                <dd data-testid="correction-id">{{ delivery.correction.correctionId }}</dd>
                <dt>出证时间 / 出证人</dt>
                <dd>{{ formatDateTime(delivery.correction.issuedAt) }} · {{ delivery.correction.issuedBy }}</dd>
                <dt>时间更正对照</dt>
                <dd data-testid="correction-time-compare">
                  <span data-testid="correction-manual">{{ delivery.correction.manualAt ? formatDateTime(delivery.correction.manualAt) : '无手工登记' }}</span>
                  → <strong data-testid="corrected-time">{{ formatDateTime(delivery.correction.correctedReceivedAt) }}</strong>
                </dd>
                <dt>更正事由</dt>
                <dd data-testid="correction-reason">{{ delivery.correction.reason }}</dd>
              </dl>
              <p class="cred-state ok">更正凭据只含编号、正文核对码与时间，不含经办附注或仅供经办段落。</p>
              <button class="btn" type="button" data-testid="correction-download-btn" @click="exportCorrection">下载更正凭据交给接班人</button>
            </template>
            <template v-else>
              <p class="cred-state">真实回执核对通过后，档案员可用真回执从原档案出具更正凭据；结案前后出具均可。</p>
              <label class="desk-field">出证人
                <input v-model="correctionBy" maxlength="60" data-testid="correction-by-input" />
              </label>
              <label class="desk-field">更正事由
                <input v-model="correctionReason" maxlength="1000" placeholder="手工时间晚于接班截止，真实回执证明早于截止，按真回执更正" data-testid="correction-reason-input" />
              </label>
              <button class="btn" type="button" data-testid="correction-issue-btn" :disabled="!delivery.receipt" @click="issueCorrectionNow">用真回执出具更正凭据</button>
              <label class="file-line">接班人载入档案员发来的更正凭据文件
                <input type="file" accept="application/json,.json" data-testid="correction-file-input" @change="readCorrectionFile" />
              </label>
            </template>
          </section>
        </div>

        <!-- 归档前两笔凭据核对 -->
        <section class="reconcile" data-testid="reconcile-panel" aria-labelledby="reconcile-title">
          <h4 id="reconcile-title">归档前核对两笔凭据</h4>
          <template v-if="recon">
            <p v-if="recon.ordering === 'manual-later'" class="warn" data-testid="ordering-warning">
              手工登记时间 {{ formatDateTime(recon.manualAt) }} 晚于实收回执时间 {{ formatDateTime(recon.receiptAt) }}<template v-if="recon.deadlineAt">；接班截止为 {{ formatDateTime(recon.deadlineAt) }}，手工时间晚于截止而真实收件早于截止</template>。
              本班归档应采用早于截止的实收时间，并通过更正凭据留痕；手工登记仍保留可查。
            </p>
            <p v-else-if="recon.ordering === 'manual-earlier'" class="ok" data-testid="ordering-ok">
              手工登记时间 {{ formatDateTime(recon.manualAt) }} 早于实收回执时间 {{ formatDateTime(recon.receiptAt) }}，请确认最终依据。
            </p>
            <p v-else-if="recon.ordering === 'equal'" class="ok" data-testid="ordering-equal">两笔凭据的收到时间一致。</p>
            <p v-else class="muted">登记手工时间并核对真实回执后，这里会对照两笔时间与接班截止。</p>
          </template>
        </section>

        <!-- 归档结案 / 已结案核对 -->
        <section class="archive-action" data-testid="archive-panel">
          <template v-if="delivery.archive">
            <div class="archive-done" data-testid="archive-confirmation">
              <h4>✓ 该交付件已归档结案 —— 再次办理只能核对同一已办档案</h4>
              <dl class="cred-fields archive-fields">
                <dt>归档结案时间</dt>
                <dd data-testid="archive-archived-at">{{ formatDateTime(delivery.archive.archivedAt) }} <small>{{ delivery.archive.archivedAt }}</small></dd>
                <dt>最终确认采用的凭据</dt>
                <dd data-testid="final-basis">{{ basisLabel(delivery.archive.basis) }}<span v-if="delivery.archive.correctionId"> · 更正凭据 {{ delivery.archive.correctionId }}</span></dd>
                <dt>最终确认的交付正文</dt>
                <dd data-testid="final-copy">{{ delivery.archive.reference }} · SHA-256 <code>{{ delivery.archive.copyDigest || '（手工登记无文件摘要）' }}</code></dd>
                <dt>最终确认的收到时间</dt>
                <dd data-testid="final-received-at">{{ formatDateTime(delivery.archive.receivedAt) }} <small>{{ delivery.archive.receivedAt }}</small></dd>
                <dt>归档人</dt>
                <dd data-testid="final-actor">{{ delivery.archive.actor || archiveActor || '档案员' }}</dd>
              </dl>
              <div class="desk-actions">
                <button class="btn" type="button" data-testid="recheck-archive-btn" @click="recheckArchive">重新打开核对本档案</button>
                <button class="btn" type="button" data-testid="archive-record-download" @click="exportArchiveRecord">下载归档核对单</button>
                <button class="btn" type="button" @click="downloadCopy(delivery.copy)">再次下载首次交付件（按原出件时间核回）</button>
              </div>
            </div>
          </template>
          <template v-else>
            <fieldset class="basis-pick">
              <legend>归档员确认最终说明：必须选择采用哪一份凭据（哪份交付正文与收到时间）</legend>
              <label class="basis-option">
                <input type="radio" name="basis" value="receipt" v-model="basisChoice" :disabled="!delivery.receipt" data-testid="basis-receipt" />
                <span>以 <strong>实收回执</strong> 结案：收到时间 {{ delivery.receipt ? formatDateTime(delivery.receipt.acknowledgedAt) : '—' }}，正文核对码与 R1 一致</span>
              </label>
              <label class="basis-option">
                <input type="radio" name="basis" value="correction" v-model="basisChoice" :disabled="!delivery.correction" data-testid="basis-correction" />
                <span>凭 <strong>更正凭据</strong> 结案：更正后收到时间 {{ delivery.correction ? formatDateTime(delivery.correction.correctedReceivedAt) : '—' }}<template v-if="delivery.correction">（{{ delivery.correction.correctionId }}）</template></span>
              </label>
              <label class="basis-option">
                <input type="radio" name="basis" value="manual" v-model="basisChoice" :disabled="!delivery.manual" data-testid="basis-manual" />
                <span>以 <strong>手工登记</strong> 结案：收到时间 {{ delivery.manual ? formatDateTime(delivery.manual.at) : '—' }}（无文件正文核对码，需归档员自行负责）</span>
              </label>
            </fieldset>
            <label class="desk-field compact">归档人
              <input v-model="archiveActor" maxlength="60" data-testid="archive-actor-input" />
            </label>
            <div class="desk-actions">
              <button class="btn primary" type="button" data-testid="archive-confirm-btn" :disabled="!hasAnyCredential" @click="confirmArchive">
                归档交付件（核对两笔凭据后结案）
              </button>
              <button class="btn" type="button" data-testid="copy-download-btn" @click="downloadCopy(delivery.copy)">下载交付件</button>
            </div>
            <p class="hint">结案时会重新校验所选凭据与当前 R1 正文的 SHA-256；编号相同但正文不同的错误回执无法核对、不能结案。</p>
          </template>
        </section>

        <details class="ledger-box" open>
          <summary>凭据办理留痕（离开档案后回来仍可看出采用了哪一份凭据）</summary>
          <ol class="ledger-list" data-testid="delivery-ledger">
            <li v-for="entry in delivery.ledger ?? []" :key="entry.seq">
              <time>{{ formatDateTime(entry.at) }}</time><span>{{ entry.label }}</span>
            </li>
            <li v-if="!(delivery.ledger && delivery.ledger.length)" class="muted">尚无办理记录。</li>
          </ol>
        </details>
      </article>
    </section>

    <section class="desk-panel" aria-labelledby="dispatch-title">
      <h3 id="dispatch-title">交接批次</h3>
      <form v-if="docket.deliveries.length" @submit.prevent="createDispatch">
        <label class="desk-field">交接批号 <input v-model="dispatchId" required maxlength="48" /></label>
        <fieldset>
          <legend>选入签发件</legend>
          <div v-for="item in docket.deliveries" :key="item.copy.reference">
            <label><input v-model="dispatchReferences" type="checkbox" :value="item.copy.reference" /> {{ item.copy.reference }} · {{ item.copy.counterparty }}</label>
          </div>
        </fieldset>
        <button class="btn" type="submit">登记交接批次</button>
      </form>
      <p v-else>签发后可将多份材料整理为一个交接包。</p>
      <ul class="reply-list">
        <li v-for="item in docket.dispatches" :key="item.id">
          {{ item.id }} · {{ item.recipient }} · {{ item.references.length }} 份
          <button class="btn" type="button" @click="exportDispatch(item.id)">下载交接包</button>
        </li>
      </ul>
    </section>
    <section v-if="delivery" class="desk-panel" aria-labelledby="reply-title">
      <h3 id="reply-title">办理修订回传</h3>
      <label>选择修订回传文件 <input type="file" accept="application/json,.json" @change="readReplyFile" /></label>
      <p v-if="!replies.length">此签发件没有登记回传。</p>
      <ul v-else class="reply-list">
        <li v-for="reply in replies" :key="JSON.stringify(reply.edit)">
          <p>{{ reply.edit.sectionId }} · {{ reply.edit.replacement }}</p>
          <button v-if="reply.nextReference" class="btn" type="button" @click="reviewKey = reply.nextReference || ''">打开后续材料</button>
          <form v-else @submit.prevent="revise(reply.edit, $event)">
            <label>后续版本 <input name="version" required maxlength="48" /></label>
            <button class="btn" type="submit">创建后续材料</button>
          </form>
        </li>
      </ul>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { listRows } from '@/data/local-store'
import ContractSections from '@/components/ContractSections.vue'
import {
  applyCorrection, applyHandover, archiveBasisLabels, buildArchiveRecord, buildManualHandover,
  closeArchive, copyDigest, counterpartySections, createRevisedPacket, downloadCopy, downloadDispatch,
  downloadJson, formatDateTime, issue, issueCorrection, isoToLocalInput, loadDocket, localInputToIso,
  packetKey, readPacket, reconciliation, register, registerDispatch, registerManual, returnForChange, samplePacket,
  saveDocket, saveReturnedEdit, updateDocket, verifyCorrectionFile, verifyHandoverRecord, verifyReceipt,
  verifyReturnedEdit, recordVerifiedReceipt,
} from '@/domain/material-circulation'
import type { ArchiveBasis, Docket, ReturnedEdit } from '@/domain/material-circulation'

const docket = ref<Docket>({ reviews: [], deliveries: [], replies: [], dispatches: [] })
const route = useRoute()
const input = ref('')
const message = ref('')
const reason = ref('')
const reviewKey = ref('')
const deliveryKey = ref('')
const dispatchId = ref('')
const dispatchReferences = ref<string[]>([])

const issueTime = ref(isoToLocalInput(new Date().toISOString()))
const manualTime = ref(isoToLocalInput(new Date().toISOString()))
const manualNote = ref('')
const deadlineTime = ref('')
const archiveActor = ref('档案员')
const basisChoice = ref<ArchiveBasis | ''>('')
const correctionBy = ref('档案员')
const correctionReason = ref('')
const copyFingerprint = ref('')

const current = computed(() => docket.value.reviews.find(review => packetKey(review.packet) === reviewKey.value))
const visibleSections = computed(() => current.value ? counterpartySections(current.value.packet) : [])
const delivery = computed(() => docket.value.deliveries.find(item => item.copy.reference === deliveryKey.value))
const replies = computed(() => docket.value.replies.filter(item => item.edit.reference === deliveryKey.value))
const recon = computed(() => delivery.value ? reconciliation(delivery.value) : null)
const hasAnyCredential = computed(() => Boolean(delivery.value?.manual || delivery.value?.receipt || delivery.value?.correction))

const basisLabel = (basis: ArchiveBasis) => archiveBasisLabels[basis]

watch(reviewKey, () => {
  reason.value = ''
  issueTime.value = isoToLocalInput(new Date().toISOString())
})

watch(deliveryKey, () => {
  manualTime.value = isoToLocalInput(new Date().toISOString())
  manualNote.value = ''
  deadlineTime.value = ''
  basisChoice.value = ''
  correctionReason.value = ''
})

watch(delivery, async selected => {
  if (!selected) {
    copyFingerprint.value = ''
    return
  }
  try {
    copyFingerprint.value = await copyDigest(selected.copy)
  } catch {
    copyFingerprint.value = ''
  }
})

function refresh() {
  try {
    docket.value = loadDocket(localStorage)
  } catch {
    message.value = '本地材料记录无法读取，请保留原记录以备核查。'
  }
}

function prepareSource() {
  const contract = route.query.contract
  if (typeof contract !== 'string' || !contract) return
  const rows = listRows('clause').filter(row => row['文档编号'] === contract && row.status === '已核准')
  if (!rows.length) {
    message.value = '这份合同没有已核准条款。'
    return
  }
  input.value = JSON.stringify({
    documentId: contract,
    revision: '',
    counterparty: '',
    sections: rows.map(row => ({
      id: `clause-${row.id}`,
      text: String(row['条款正文'] ?? ''),
      format: '正文',
      scope: '仅供经办',
    })),
  }, null, 2)
  message.value = '已载入核准条款。请确认版本、交付对象及每段的阅览范围。'
}

onMounted(() => {
  refresh()
  prepareSource()
  window.addEventListener('storage', refresh)
})
onUnmounted(() => window.removeEventListener('storage', refresh))

async function chooseFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return
  try {
    if (file.size > 256 * 1024) throw new Error('材料超过 256 KiB')
    input.value = await file.text()
    message.value = '文件已载入，确认内容后登记。'
  } catch (error) {
    message.value = error instanceof Error ? error.message : '文件无法读取'
  } finally {
    target.value = ''
  }
}

function change(action: (current: Docket) => void, feedback: string): boolean {
  try {
    docket.value = updateDocket(localStorage, action)
    message.value = feedback
    return true
  } catch (error) {
    message.value = error instanceof Error ? error.message : '材料无法办理'
    return false
  }
}

async function runAsync(action: (data: Docket) => unknown | Promise<unknown>, feedback: string): Promise<boolean> {
  try {
    const data = loadDocket(localStorage)
    await action(data)
    saveDocket(localStorage, data)
    docket.value = data
    message.value = feedback
    return true
  } catch (error) {
    message.value = error instanceof Error ? error.message : '材料无法办理'
    return false
  }
}

function receive() {
  let key = ''
  if (change(data => {
    const packet = readPacket(input.value)
    register(data, packet)
    key = packetKey(packet)
  }, '材料已登记。')) {
    reviewKey.value = key
    reason.value = ''
    input.value = ''
  }
}

function issueCurrent() {
  let at: string
  try {
    at = localInputToIso(issueTime.value)
  } catch (error) {
    message.value = error instanceof Error ? error.message : '签发时间无效'
    return
  }
  if (change(data => issue(data, reviewKey.value, at), '交付件已签发；首次出件时间已固定，可下载交付件交给收件人。')) {
    deliveryKey.value = reviewKey.value
  }
}

function returnCurrent() {
  if (change(data => returnForChange(data, reviewKey.value, reason.value), '材料已退回。')) reason.value = ''
}

async function checkReceiptFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  const copy = delivery.value?.copy
  if (!copy || !file) return
  try {
    if (file.size > 8192) throw new Error('收件回执文件超过 8 KiB')
    const receipt = await verifyReceipt(await file.text(), copy)
    if (deliveryKey.value !== copy.reference) throw new Error('选中的签发件已改变，请重新选择回执文件')
    const ok = await runAsync(
      data => recordVerifiedReceipt(data, receipt),
      '收件回执文件已核对：正文核对码一致，实收时间已独立保存；原手工登记时间仍保留在①号凭据中。',
    )
    if (ok) basisChoice.value = 'receipt'
  } catch (error) {
    message.value = error instanceof Error ? error.message : '收件回执无法核对'
  } finally {
    target.value = ''
  }
}

async function readCorrectionFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  const copy = delivery.value?.copy
  if (!copy || !file) return
  try {
    if (file.size > 16 * 1024) throw new Error('更正凭据文件超过 16 KiB')
    const correction = await verifyCorrectionFile(await file.text(), copy)
    if (deliveryKey.value !== correction.reference) throw new Error('选中的签发件已改变，请重新选择更正凭据')
    const ok = await runAsync(
      data => applyCorrection(data, correction),
      `更正凭据 ${correction.correctionId} 已核对载入，可选择“凭更正凭据结案”办理本次归档。`,
    )
    if (ok) basisChoice.value = 'correction'
  } catch (error) {
    message.value = error instanceof Error ? error.message : '更正凭据无法核对'
  } finally {
    target.value = ''
  }
}

async function readHandoverFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  const copy = delivery.value?.copy
  if (!copy || !file) return
  try {
    if (file.size > 16 * 1024) throw new Error('手工交接材料超过 16 KiB')
    const handover = await verifyHandoverRecord(await file.text(), copy)
    if (deliveryKey.value !== handover.reference) throw new Error('选中的签发件已改变，请重新选择交接材料')
    const ok = await runAsync(
      data => applyHandover(data, handover),
      '带手工时间的交接材料已载入，手工登记凭据单独留存，不会被后续回执覆盖。',
    )
    if (ok) basisChoice.value = 'manual'
  } catch (error) {
    message.value = error instanceof Error ? error.message : '手工交接材料无法核对'
  } finally {
    target.value = ''
  }
}

function submitManual() {
  const key = deliveryKey.value
  if (!key) return
  let at = ''
  let deadlineAt: string | null = null
  try {
    at = localInputToIso(manualTime.value)
    deadlineAt = deadlineTime.value ? localInputToIso(deadlineTime.value) : null
  } catch (error) {
    message.value = error instanceof Error ? error.message : '手工登记时间无效'
    return
  }
  change(
    data => registerManual(data, key, at, { note: manualNote.value, deadlineAt }),
    '手工登记的收到时间已单独保存（①号凭据）；之后核对真实回执也不会覆盖它。',
  )
}

function issueCorrectionNow() {
  const key = deliveryKey.value
  if (!key) return
  change(
    data => issueCorrection(data, key, {
      at: new Date().toISOString(),
      issuedBy: correctionBy.value,
      reason: correctionReason.value,
    }),
    '更正凭据已由档案员出具；可下载交给接班人，或直接选择“凭更正凭据结案”。',
  )
  basisChoice.value = 'correction'
}

function exportCorrection() {
  const correction = delivery.value?.correction
  if (!correction) return
  try {
    downloadJson(correction, `${correction.reference.replace('/', '-')}-correction.json`)
    message.value = '更正凭据已下载；文件只含编号、正文核对码与时间对照，不含经办附注。'
  } catch (error) {
    message.value = error instanceof Error ? error.message : '更正凭据无法下载'
  }
}

async function exportManualHandover() {
  const key = deliveryKey.value
  if (!key) return
  try {
    const handover = await buildManualHandover(loadDocket(localStorage), key)
    downloadJson(handover, `${handover.reference.replace('/', '-')}-manual-handover.json`)
    message.value = '带手工时间的交接材料已下载，供档案员/接班人核对。'
  } catch (error) {
    message.value = error instanceof Error ? error.message : '手工交接材料无法下载'
  }
}

async function confirmArchive() {
  const key = deliveryKey.value
  const currentDelivery = delivery.value
  if (!key || !currentDelivery) return
  if (!basisChoice.value) {
    message.value = '请先在上方三笔凭据中明确选择本次归档最终采用的依据（手工登记 / 实收回执 / 更正凭据）。'
    return
  }
  const basis: ArchiveBasis = basisChoice.value
  if (basis === 'manual' && !currentDelivery.manual) {
    message.value = '请先登记手工收件时间，再选择手工登记凭据结案。'
    return
  }
  if (basis === 'receipt' && !currentDelivery.receipt) {
    message.value = '请先核对与 R1 正文一致的实收回执，再以实收凭据结案。'
    return
  }
  if (basis === 'correction' && !currentDelivery.correction) {
    message.value = '请先出具或载入更正凭据，再凭更正凭据结案。'
    return
  }
  const ok = await runAsync(
    async data => {
      await closeArchive(data, key, { basis, at: new Date().toISOString(), actor: archiveActor.value })
    },
    `已按“${archiveBasisLabels[basis]}”准确核对两笔凭据并归档结案；最终确认的正文与收到时间已写入档案。`,
  )
  if (ok) basisChoice.value = basis
}

function recheckArchive() {
  refresh()
  message.value = '该签发件已归档结案：这里只核对同一已办档案及其最终采用的凭据，不会再产生冲突的实收时间。'
}

function exportArchiveRecord() {
  const currentDelivery = delivery.value
  if (!currentDelivery) return
  try {
    const record = buildArchiveRecord(currentDelivery)
    downloadJson(record, `${record.confirmation.reference.replace('/', '-')}-archive-record.json`)
    message.value = '归档核对单已下载，可用于与归档员手里的登记互相核对。'
  } catch (error) {
    message.value = error instanceof Error ? error.message : '归档核对单无法下载'
  }
}

async function readReplyFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  const copy = delivery.value?.copy
  if (!copy || !file) return
  try {
    if (file.size > 16 * 1024) throw new Error('修订回传文件超过 16 KiB')
    const edit = await verifyReturnedEdit(await file.text(), copy)
    if (deliveryKey.value !== copy.reference) throw new Error('签发件已切换，请重新选择回传文件')
    change(data => saveReturnedEdit(data, edit), '修订回传已登记。')
  } catch (error) {
    message.value = error instanceof Error ? error.message : '修订回传无法办理'
  } finally {
    target.value = ''
  }
}

function revise(edit: ReturnedEdit, event: Event) {
  const form = event.target as HTMLFormElement
  const version = String(new FormData(form).get('version') ?? '')
  let next = ''
  if (change(data => { next = createRevisedPacket(data, edit, version) }, '后续材料已登记，等待审阅。')) {
    reviewKey.value = next
    reason.value = ''
  }
}

function createDispatch() {
  if (change(data => registerDispatch(data, dispatchId.value, dispatchReferences.value, new Date().toISOString()), '交接批次已登记。')) {
    dispatchId.value = ''
    dispatchReferences.value = []
  }
}

function exportDispatch(id: string) {
  try {
    downloadDispatch(loadDocket(localStorage), id)
  } catch (error) {
    message.value = error instanceof Error ? error.message : '交接包无法下载'
  }
}
</script>

<style scoped>
.circulation { max-width: 72rem; }
.desk-panel { margin-block: 1rem; padding: 1rem; border: 1px solid #d7dee8; border-radius: .5rem; background: white; }
.desk-panel h3 { margin: 0 0 .8rem; }
.desk-actions { display: flex; align-items: center; flex-wrap: wrap; gap: .6rem; }
.desk-field { display: grid; gap: .35rem; margin-block: .75rem; max-width: 44rem; }
.desk-field.inline { grid-auto-flow: column; align-items: center; max-width: 26rem; }
.desk-field.compact { max-width: 16rem; }
.desk-field textarea, .desk-field input, .desk-field select { font: inherit; padding: .5rem; border: 1px solid #aab5c3; border-radius: .3rem; width: 100%; }
.desk-columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: 1rem; margin-block: .75rem; }
.desk-columns section { padding: .7rem; background: #f6f8fa; border-radius: .3rem; }
.desk-columns h4 { margin: 0; }
.desk-feedback { padding: .7rem; background: #eef4fc; border: 1px solid #cfe0f7; border-radius: .4rem; }
.reply-list { padding-inline-start: 1.5rem; }
.delivery-record { border-top: 1px dashed #d7dee8; padding-top: .8rem; }
.delivery-head .delivery-title { font-size: 1.05rem; margin: .2rem 0; }
.delivery-meta { margin: .25rem 0; font-size: .85rem; color: #334155; }
.delivery-meta small { color: #64748b; margin-inline-start: .4rem; }
.credential-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); gap: .8rem; margin-block: .9rem; }
.cred-card { border: 1px solid #d7dee8; border-radius: .5rem; padding: .8rem; background: #fbfdff; display: flex; flex-direction: column; gap: .5rem; }
.cred-card.is-set { border-color: #9cc7b4; background: #f4faf6; }
.cred-card h4 { margin: 0; font-size: .95rem; }
.cred-fields { display: grid; grid-template-columns: auto 1fr; gap: .3rem .7rem; margin: 0; font-size: .83rem; }
.cred-fields dt { color: #5b6b7d; }
.cred-fields dd { margin: 0; overflow-wrap: anywhere; }
.cred-fields small { color: #64748b; font-size: .75rem; }
.cred-fields code { font-size: .72rem; word-break: break-all; }
.manual-note { white-space: pre-wrap; }
.cred-state { margin: .2rem 0; font-size: .83rem; color: #5b6b7d; }
.cred-state.ok, .ok { color: #176c4b; }
.warn { color: #9a4a00; background: #fff4e5; border: 1px solid #f0c98f; border-radius: .4rem; padding: .55rem .7rem; font-size: .88rem; }
.muted { color: #64748b; }
.file-line { display: grid; gap: .3rem; font-size: .83rem; color: #334155; margin-top: auto; }
.file-line input { font: inherit; font-size: .8rem; }
.link { color: var(--brand); font-size: .83rem; }
.reconcile { border: 1px solid #d7dee8; border-radius: .5rem; padding: .7rem .9rem; margin-block: .8rem; background: #f8fafc; }
.reconcile h4 { margin: 0 0 .4rem; }
.reconcile p { margin: .3rem 0; font-size: .88rem; }
.basis-pick { border: 1px solid #d7dee8; border-radius: .5rem; padding: .7rem .9rem; margin: .6rem 0; display: grid; gap: .45rem; }
.basis-pick legend { font-size: .88rem; font-weight: 600; padding-inline: .3rem; }
.basis-option { display: flex; gap: .5rem; align-items: flex-start; font-size: .88rem; }
.basis-option input { margin-top: .2rem; }
.hint { font-size: .8rem; color: #64748b; }
.archive-done { border: 1px solid #9cc7b4; background: #f1f8f4; border-radius: .5rem; padding: .9rem 1rem; }
.archive-done h4 { margin: 0 0 .6rem; color: #176c4b; }
.archive-fields { grid-template-columns: 11rem 1fr; }
.ledger-box { margin-top: .9rem; border-top: 1px dashed #d7dee8; padding-top: .6rem; }
.ledger-box summary { cursor: pointer; font-size: .88rem; font-weight: 600; }
.ledger-list { margin: .5rem 0 0; padding-inline-start: 1.4rem; font-size: .82rem; display: grid; gap: .25rem; }
.ledger-list time { color: #64748b; margin-inline-end: .5rem; font-variant-numeric: tabular-nums; }
</style>
