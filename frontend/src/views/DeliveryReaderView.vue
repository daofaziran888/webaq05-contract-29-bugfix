<template>
  <section class="page">
    <div class="page-head"><h2>交付件查验</h2></div>
    <p class="reader-note">独立查验入口只打开交付件中明确标为“对方可阅”的段落；经办备注与仅供经办的段落不会出现在副本或回执中。</p>
    <label>选择合同交付件 <input type="file" accept="application/json,.json" data-testid="copy-file-input" @change="openCopy" /></label>
    <label class="reader-field">选择合同交接包 <input type="file" accept="application/json,.json" @change="openDispatch" /></label>
    <label v-if="bundle.length" class="reader-field">交接包内的签发件
      <select v-model="reference" @change="selectDispatchCopy">
        <option value="">请选择签发件</option>
        <option v-for="item in bundle" :key="item.reference" :value="item.reference">{{ item.reference }}</option>
      </select>
    </label>
    <p v-if="message" role="status" :class="messageKind === 'error' ? 'error-text' : ''" data-testid="reader-message">{{ message }}</p>
    <article v-if="copy" aria-label="收到的交付件" data-testid="reader-copy">
      <h3 data-testid="reader-reference">{{ copy.reference }}</h3>
      <p>交付对象 {{ copy.counterparty }}</p>
      <p class="reader-meta">首次出件时间：<time data-testid="reader-issued-at">{{ formatDateTime(copy.issuedAt) }}</time> <small>{{ copy.issuedAt }}</small></p>
      <p class="reader-meta">正文核对码 SHA-256：<code data-testid="reader-copy-digest">{{ fingerprint || '计算中…' }}</code></p>
      <ContractSections :sections="copy.sections" />
      <div class="reader-actions">
        <button class="btn primary" type="button" :disabled="busy" data-testid="receipt-generate-btn" @click="confirm">下载收件回执（证明从这份正文收到）</button>
      </div>
      <section class="reader-check" aria-label="回执核对">
        <h4>核对收件回执文件</h4>
        <label>选择回执 JSON <input type="file" accept="application/json,.json" data-testid="reader-receipt-file-input" @change="checkReceiptFile" /></label>
        <p v-if="receiptResult" :class="receiptResult.ok ? 'ok-text' : 'error-text'" role="status" data-testid="reader-receipt-result">
          {{ receiptResult.text }}
        </p>
      </section>
      <form class="reply-form" @submit.prevent="returnEdit">
        <h4>回传修订</h4>
        <label>拟修改段落
          <select v-model="sectionId" required>
            <option value="">请选择段落</option>
            <option v-for="section in copy.sections" :key="section.id" :value="section.id">{{ section.id }}</option>
          </select>
        </label>
        <label>拟改正文 <textarea v-model="replacement" rows="3" required maxlength="2000" /></label>
        <button class="btn" type="submit" :disabled="busy">下载修订回传</button>
      </form>
    </article>
  </section>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import ContractSections from '@/components/ContractSections.vue'
import {
  copyDigest, downloadJson, formatDateTime, makeReceipt, makeReturnedEdit, readCopy, readDispatchFile,
  verifyReceipt,
} from '@/domain/material-circulation'
import type { Copy } from '@/domain/material-circulation'

const copy = ref<Copy | null>(null)
const message = ref('')
const messageKind = ref<'info' | 'error'>('info')
const bundle = ref<Copy[]>([])
const reference = ref('')
const busy = ref(false)
const sectionId = ref('')
const replacement = ref('')
const fingerprint = ref('')
const receiptResult = ref<{ ok: boolean; text: string } | null>(null)
let selection = 0

watch(copy, async selected => {
  receiptResult.value = null
  fingerprint.value = ''
  if (selected) {
    try {
      fingerprint.value = await copyDigest(selected)
    } catch {
      fingerprint.value = ''
    }
  }
})

function resetCopy() {
  copy.value = null
  sectionId.value = ''
  replacement.value = ''
  message.value = ''
  messageKind.value = 'info'
  receiptResult.value = null
}

function showError(error: unknown, fallback: string) {
  messageKind.value = 'error'
  message.value = error instanceof Error ? error.message : fallback
}

function selectDispatchCopy() {
  selection++
  resetCopy()
  copy.value = bundle.value.find(item => item.reference === reference.value) ?? null
}

async function openDispatch(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return
  const request = ++selection
  resetCopy()
  bundle.value = []
  reference.value = ''
  target.value = ''
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('交接包超过 2 MiB')
    const received = readDispatchFile(await file.text())
    if (request === selection) {
      bundle.value = received.copies
      messageKind.value = 'info'
      message.value = `交接批次 ${received.batch}：${received.copies.length} 份签发件。`
    }
  } catch (error) {
    if (request === selection) showError(error, '交接包无法打开')
  }
}

async function openCopy(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return
  const request = ++selection
  resetCopy()
  bundle.value = []
  reference.value = ''
  target.value = ''
  try {
    if (file.size > 256 * 1024) throw new Error('交付件文件超过 256 KiB')
    const received = readCopy(await file.text())
    if (request === selection) {
      copy.value = received
      messageKind.value = 'info'
      message.value = '交付件已打开：仅包含对方可阅段落，可生成与这份正文绑定的收件回执。'
    }
  } catch (error) {
    if (request === selection) showError(error, '交付件无法读取')
  }
}

async function checkReceiptFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  const selected = copy.value
  if (!file || !selected) return
  target.value = ''
  try {
    if (file.size > 8192) throw new Error('收件回执文件超过 8 KiB')
    const receipt = await verifyReceipt(await file.text(), selected)
    receiptResult.value = {
      ok: true,
      text: `回执与本交付件正文核对一致：编号 ${receipt.reference}，实际收到时间 ${formatDateTime(receipt.acknowledgedAt)}（${receipt.acknowledgedAt}）。`,
    }
    messageKind.value = 'info'
    message.value = '独立查验：该回执确实从当前这份 R1 正文生成。'
  } catch (error) {
    receiptResult.value = { ok: false, text: error instanceof Error ? error.message : '收件回执无法核对' }
    showError(error, '收件回执无法核对')
  }
}

async function confirm() {
  const selected = copy.value
  if (!selected || busy.value) return
  const request = selection
  busy.value = true
  try {
    const receipt = await makeReceipt(selected)
    if (request === selection) {
      downloadJson(receipt, `${selected.documentId}-${selected.revision}-receipt.json`)
      messageKind.value = 'info'
      message.value = `收件回执已生成并下载，回执绑定本份正文核对码，收到时间 ${receipt.acknowledgedAt}。`
    }
  } catch (error) {
    if (request === selection) showError(error, '收件回执无法生成')
  } finally {
    busy.value = false
  }
}
async function returnEdit() {
  const selected = copy.value
  if (!selected || busy.value) return
  const request = selection
  busy.value = true
  try {
    const edit = await makeReturnedEdit(selected, sectionId.value, replacement.value)
    if (request === selection) {
      downloadJson(edit, `${selected.documentId}-${selected.revision}-edit.json`)
      messageKind.value = 'info'
      message.value = '修订回传已生成。'
    }
  } catch (error) {
    if (request === selection) showError(error, '修订回传无法生成')
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.reader-note { color: #50665e; font-size: .85rem; background: #eef4f0; border: 1px solid #cfdbd5; border-radius: .4rem; padding: .6rem .8rem; }
.reader-field { display: block; margin-block: .65rem; }
.reader-meta { font-size: .83rem; color: #334155; margin: .2rem 0; }
.reader-meta small { color: #64748b; }
.reader-meta code { font-size: .72rem; word-break: break-all; }
.reader-actions { margin-block: .6rem; }
.reader-check { border: 1px solid #cfdbd5; border-radius: .5rem; padding: .7rem .9rem; margin-block: .8rem; background: #f8faf8; }
.reader-check h4 { margin: 0 0 .4rem; }
.reader-check label { display: grid; gap: .35rem; font-size: .85rem; }
.ok-text { color: #176c4b; }
.reply-form { margin-block: 1rem; }
.reply-form label { display: grid; gap: .35rem; max-width: 40rem; margin-block: .65rem; }
.reply-form textarea, .reply-form select { font: inherit; padding: .4rem; }
</style>
