import type {
  HintResponse,
  LabEventResponse,
  LabFileEntry,
  LabPrepStep,
  LabSessionResponse,
  LabStage,
  LabStatus,
  RedeployResponse,
  VerificationResponse,
  VerificationStatus,
} from '@/api/generated/types.gen'

/** 준비 단계(hackforge-docs ADR 021). 진행 순서 */
export const PREP_STEPS: [LabPrepStep, string][] = [
  ['SPACE', '실습 공간 만들기'],
  ['CONTAINER', '컨테이너 시작'],
  ['LOADING', '실습 서비스 불러오기'],
  ['STARTING', '서비스 시작과 상태 확인'],
]

/** 상태 조회 간격(openapi.yaml lab 태그). 끝난 세션은 조회하지 않는다 */
export function labPollInterval(status: LabStatus | undefined): number | false {
  if (status === 'READY') return 10_000
  if (status === 'DELETED' || status === 'FAILED') return false
  return 2_500
}

export const isEnded = (status: LabStatus) => status === 'DELETED' || status === 'FAILED'

/** 끝난 세션의 안내. [제목, 설명] */
export function endNotice(
  lab: Pick<LabSessionResponse, 'status' | 'endReason' | 'completedAt'>,
): [string, string] {
  if (lab.status === 'FAILED' || (lab.status === 'TERMINATING' && !lab.endReason))
    return [
      '실습 환경을 만들지 못했어요',
      '잠시 뒤 다시 시작해 주세요. 계속 안 되면 관리자에게 알려 주세요.',
    ]
  switch (lab.endReason) {
    case 'IDLE':
      return lab.completedAt
        ? ['실습을 완료했어요', '완료한 뒤 입력이 없어 실습 환경을 정리했어요.']
        : [
            '입력이 없어 실습이 끝났어요',
            '30분 동안 입력이 없으면 실습 환경을 정리해요. 다시 시작하면 처음 상태로 만들어요.',
          ]
    case 'POD_LOST':
      return [
        '실습 환경에 문제가 생겨 끝났어요',
        '메모리나 디스크를 너무 많이 쓰면 이렇게 될 수 있어요. 다시 시작해 주세요.',
      ]
    case 'ADMIN':
      return ['관리자가 실습을 종료했어요', '궁금한 점은 관리자에게 문의해 주세요.']
    default:
      return ['실습을 종료했어요', '실습 환경을 정리했어요.']
  }
}

/** 남은 시간을 분:초로. 0보다 작으면 0:00 */
export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

/** 웹 터미널 WebSocket 주소(ADR 022). 같은 호스트의 `/api` 아래 */
export function terminalUrl(
  labId: number,
  location: Pick<Location, 'protocol' | 'host'> = window.location,
) {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${scheme}://${location.host}/api/labs/${labId}/terminal`
}

/** 서버가 터미널을 닫은 이유(openapi.yaml `openLabTerminal`). 다시 연결할 수 있는지와 안내 */
export function terminalCloseNotice(code: number): { text: string; retry: boolean } {
  switch (code) {
    case 1000:
      return { text: '셸이 끝났어요.', retry: true }
    case 4410:
      return { text: '실습이 끝나 터미널이 닫혔어요.', retry: false }
    case 4409:
      return { text: '실습 환경이 아직 준비되지 않았어요.', retry: true }
    case 4429:
      return { text: '터미널은 한 실습에 3개까지 열 수 있어요.', retry: false }
    case 4404:
      return { text: '실습을 찾을 수 없어요.', retry: false }
    default:
      return { text: '터미널 연결이 끊겼어요.', retry: true }
  }
}

/** 터미널과 코드 편집기의 글자 크기(px). 둘은 따로 정하고 브라우저에 저장한다 */
export const FONT_SIZE = { min: 11, max: 20, initial: 13 }

export const clampFontSize = (size: number) =>
  Math.min(FONT_SIZE.max, Math.max(FONT_SIZE.min, Math.round(size)))

/** 저장된 값을 읽는다. 없거나 숫자가 아니면 기본값 */
export function readFontSize(stored: string | null): number {
  const size = Number(stored)
  return stored && Number.isFinite(size) ? clampFontSize(size) : FONT_SIZE.initial
}

/** 힌트가 순서마다 알려 주는 것(ADR 023, ADR 024) */
const HINT_KIND: Record<LabStage, string[]> = {
  ATTACK: ['방향', '위치', '공격 방법'],
  DEFENSE: ['방향', '위치', '고치는 방법'],
}

export function hintTitle(stage: LabStage, position: number): string {
  const kind = HINT_KIND[stage][position - 1]
  const name = `${stage === 'ATTACK' ? '공격' : '방어'} 힌트 ${position}`
  return kind ? `${name} · ${kind}` : name
}

export type LabRecord = {
  key: string
  at: string
  title: string
  detail?: string
  status?: VerificationStatus
  /** 어느 학습 단계의 일인지. 상태 변경(시작, 준비, 종료)은 없음 */
  stage?: LabStage
  /** 굵게 보일 이정표(시작, 완료, 종료) */
  milestone?: boolean
}

/** 실습 화면 "기록": 검증과 힌트 열람을 최근 순으로. 방어 검증은 몇 번째인지 붙인다 */
export function labRecords(
  verifications: VerificationResponse[],
  hints: HintResponse[],
  redeploys: RedeployResponse[] = [],
): LabRecord[] {
  const defenseOrder = verifications
    .filter((v) => v.type === 'DEFENSE')
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .map((v) => v.id)
  const records: LabRecord[] = [
    ...verifications.map((v) => ({
      key: `v${v.id}`,
      at: v.startedAt,
      title:
        v.type === 'ATTACK'
          ? '공격 검증'
          : `방어 검증 ${String(defenseOrder.indexOf(v.id) + 1).padStart(2, '0')}`,
      detail:
        v.status === 'RUNNING'
          ? '검증 중'
          : [v.afterSolution && '해답 확인 후', withDuration(v.message, v.durationMs)]
              .filter(Boolean)
              .join(' · '),
      status: v.status,
      stage: v.type,
    })),
    ...redeploys.map((r) => ({
      key: `r${r.id}`,
      at: r.startedAt,
      title: r.kind === 'REDEPLOY' ? '재배포' : '서비스 초기화',
      detail: r.status === 'RUNNING' ? '진행 중' : withDuration(r.message, r.durationMs),
      // 성공은 판정 표시 없이 줄만, 실패만 눈에 띄게
      status: r.status === 'SUCCESS' ? undefined : r.status,
      stage: 'DEFENSE' as const,
    })),
    ...hints.map((h) => ({
      key: `h${h.stage}${h.position}`,
      at: h.revealedAt,
      title: `${hintTitle(h.stage, h.position)} 열람`,
      stage: h.stage,
    })),
  ]
  return records.sort((a, b) => b.at.localeCompare(a.at))
}

function withDuration(message: string | null, durationMs: number | null) {
  return [message, durationMs != null && `${(durationMs / 1000).toFixed(1)}초`]
    .filter(Boolean)
    .join(' · ')
}

/** 기록의 시각(로컬 시:분) */
export const clockTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })

export type FileNode = {
  /** 폴더나 파일 이름 */
  name: string
  /** `/app` 기준 경로 */
  path: string
  depth: number
  /** 파일이면 목록 항목, 폴더면 없음 */
  entry?: LabFileEntry
}

/** 탐색기: 파일 목록(경로)을 폴더 먼저, 이름순으로 펼친 트리 */
export function fileTree(entries: LabFileEntry[]): FileNode[] {
  type Dir = { dirs: Map<string, Dir>; files: LabFileEntry[] }
  const root: Dir = { dirs: new Map(), files: [] }
  for (const entry of entries) {
    const parts = entry.path.split('/')
    let dir = root
    for (const part of parts.slice(0, -1)) {
      if (!dir.dirs.has(part)) dir.dirs.set(part, { dirs: new Map(), files: [] })
      dir = dir.dirs.get(part)!
    }
    dir.files.push(entry)
  }
  const nodes: FileNode[] = []
  const walk = (dir: Dir, prefix: string, depth: number) => {
    for (const [name, child] of [...dir.dirs].sort(([a], [b]) => a.localeCompare(b))) {
      nodes.push({ name, path: prefix + name, depth })
      walk(child, `${prefix}${name}/`, depth + 1)
    }
    for (const entry of [...dir.files].sort((a, b) => a.path.localeCompare(b.path)))
      nodes.push({ name: entry.path.split('/').pop()!, path: entry.path, depth, entry })
  }
  walk(root, '', 0)
  return nodes
}

const LANGUAGES: Record<string, string> = {
  php: 'php',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  java: 'java',
  go: 'go',
  rb: 'ruby',
  sql: 'sql',
  yaml: 'yaml',
  yml: 'yaml',
  json: 'javascript',
  html: 'html',
  htm: 'html',
  css: 'css',
  sh: 'shell',
  md: 'markdown',
  xml: 'xml',
}

/** 편집기 언어(Monaco 언어 id). Dockerfile은 이름으로 */
export function languageOf(path: string): string {
  const name = path.split('/').pop()!
  if (name.startsWith('Dockerfile')) return 'dockerfile'
  const dot = name.lastIndexOf('.')
  return (dot > 0 && LANGUAGES[name.slice(dot + 1).toLowerCase()]) || 'plaintext'
}

export type LineChange = { line: number; kind: 'added' | 'modified' | 'deleted' }

/** 가운데 비교 표가 이보다 크면 줄 맞추기 없이 통째로 바뀐 것으로 본다 */
const MAX_DIFF_CELLS = 4_000_000

/**
 * 원본과 지금 코드의 줄 비교(ADR 029). 편집기 막대용으로 지금 코드의 줄 번호(1부터)마다 더함·바뀜을,
 * 지운 줄은 그 자리 다음 줄에 표시를 준다. 원본에 없는 파일(null)은 모든 줄이 더한 줄이다.
 * 공통 앞뒤 줄을 잘라 내고 가운데만 LCS로 맞춘다
 */
export function lineChanges(
  original: string | null,
  current: string,
): { added: number; removed: number; lines: LineChange[] } {
  const a = original === null ? [] : original.split('\n')
  const b = current.split('\n')
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  const n = endA - start
  const m = endB - start
  // ponytail: O(n·m) LCS, 가운데가 아주 크면 통째로 바뀐 것으로 본다. 필요하면 Myers diff로 바꾼다
  const lcs = new Int32Array(n * m <= MAX_DIFF_CELLS ? (n + 1) * (m + 1) : 0)
  if (lcs.length)
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        lcs[i * (m + 1) + j] =
          a[start + i] === b[start + j]
            ? lcs[(i + 1) * (m + 1) + j + 1] + 1
            : Math.max(lcs[(i + 1) * (m + 1) + j], lcs[i * (m + 1) + j + 1])

  const lines: LineChange[] = []
  let added = 0
  let removed = 0
  let deletes = 0
  let inserts: number[] = []
  // 같은 줄을 만날 때마다 그 앞의 지움·더함 묶음을 표시로 바꾼다
  const flush = (nextLine: number) => {
    inserts.forEach((line, k) => lines.push({ line, kind: k < deletes ? 'modified' : 'added' }))
    if (deletes > 0 && inserts.length === 0)
      lines.push({ line: Math.max(1, Math.min(nextLine, b.length)), kind: 'deleted' })
    added += inserts.length
    removed += deletes
    deletes = 0
    inserts = []
  }
  let i = 0
  let j = 0
  while (i < n || j < m) {
    const same = i < n && j < m && a[start + i] === b[start + j]
    if (same && lcs.length) {
      flush(start + j + 1)
      i++
      j++
    } else if (
      j >= m ||
      (i < n && lcs.length && lcs[(i + 1) * (m + 1) + j] >= lcs[i * (m + 1) + j + 1])
    ) {
      deletes++
      i++
    } else if (i >= n || lcs.length) {
      inserts.push(start + j + 1)
      j++
    } else {
      // 비교 표 없이: 남은 원본은 지우고 남은 지금 코드는 더한다
      deletes += n - i
      i = n
    }
  }
  flush(start + m + 1)
  return { added, removed, lines }
}

export const END_REASON_SHORT: Record<NonNullable<LabSessionResponse['endReason']>, string> = {
  USER: '직접 종료',
  IDLE: '입력 없음',
  POD_LOST: '환경 오류',
  ADMIN: '관리자 종료',
}

/**
 * 세션 하나의 결과 한 줄(홈의 최근 기록, 내 실습 기록). 완료는 첫 방어 검증 PASS.
 * 해답 확인 후 완료는 완료 전에 해답을 열었을 때만이다. 완료 뒤에 연 해답은 결과를 바꾸지 않는다(ADR 036)
 */
export function labResult(
  lab: Pick<LabSessionResponse, 'status' | 'endReason' | 'completedAt' | 'solutionViewedAt'>,
): { label: string; tone: 'active' | 'pass' | 'muted' } {
  if (lab.completedAt)
    return {
      label:
        lab.solutionViewedAt && Date.parse(lab.solutionViewedAt) <= Date.parse(lab.completedAt)
          ? '해답 확인 후 완료'
          : '완료',
      tone: 'pass',
    }
  if (lab.status === 'FAILED') return { label: '생성 실패', tone: 'muted' }
  if (!isEnded(lab.status) && !lab.endReason) return { label: '진행 중', tone: 'active' }
  return {
    label: lab.endReason ? `끝내지 못함 · ${END_REASON_SHORT[lab.endReason]}` : '끝내지 못함',
    tone: 'muted',
  }
}

/** 세션 하나의 진행 한 줄(최근 기록): 어디까지 했는지와 걸린 시간. 결과는 labResult가 따로 보여 준다 */
export function labSummary(
  lab: Pick<
    LabSessionResponse,
    'status' | 'endReason' | 'stage' | 'attackSkipped' | 'defenseAttempts' | 'createdAt' | 'endedAt'
  >,
  now: number,
): string {
  if (lab.status === 'FAILED') return '실습 환경을 만들지 못했어요'
  const live = !isEnded(lab.status) && !lab.endReason
  const parts = []
  if (lab.attackSkipped) parts.push('공격 건너뜀')
  if (lab.defenseAttempts > 0) parts.push(`방어 검증 ${lab.defenseAttempts}번`)
  else if (!lab.attackSkipped) parts.push(lab.stage === 'ATTACK' ? '공격 단계' : '방어 단계')
  const time = labDuration(lab, now)
  parts.push(live ? `${time}째` : time)
  return parts.join(' · ')
}

/** 세션이 걸린 시간(분, 1시간 넘으면 시간과 분). 진행 중이면 지금까지 */
export function labDuration(
  lab: Pick<LabSessionResponse, 'status' | 'endReason' | 'createdAt' | 'endedAt'>,
  now: number,
): string {
  const live = !isEnded(lab.status) && !lab.endReason
  const end = live || !lab.endedAt ? now : Date.parse(lab.endedAt)
  const minutes = Math.max(1, Math.floor((end - Date.parse(lab.createdAt)) / 60_000))
  return minutes < 60 ? `${minutes}분` : `${Math.floor(minutes / 60)}시간 ${minutes % 60}분`
}

/**
 * 내 실습 기록의 세션 하나: 상태 변경(ADR 026)과 검증·힌트·재배포, 완료, 해답 열람을 오래된 순으로.
 * 준비 중 세부 상태와 정리 완료(DELETED)는 빼고, 준비 완료에는 걸린 시간을 붙인다
 */
export function sessionRecords(
  lab: Pick<LabSessionResponse, 'endReason' | 'completedAt' | 'solutionViewedAt'> &
    Partial<Pick<LabSessionResponse, 'createdAt'>>,
  events: LabEventResponse[],
  verifications: VerificationResponse[],
  hints: HintResponse[],
  redeploys: RedeployResponse[],
): LabRecord[] {
  const records: LabRecord[] = []
  let preparing = ''
  events.forEach((e, i) => {
    const record = (title: string, detail?: string) =>
      records.push({
        // 생성 실패는 화면이 실패 색으로 보이도록 이름을 정해 둔다(세션마다 한 번)
        key: e.toStatus === 'FAILED' ? 'failed' : `e${i}`,
        at: e.at,
        title,
        detail,
        milestone: e.fromStatus === null || e.toStatus === 'TERMINATING' || e.toStatus === 'FAILED',
      })
    if (e.fromStatus === null) {
      preparing = e.at
      record('실습 시작')
    } else if (
      e.fromStatus === 'READY' &&
      (e.toStatus === 'CREATING' || e.toStatus === 'INITIALIZING')
    ) {
      preparing = e.at
      record('실습 환경 다시 만들기')
    } else if (e.toStatus === 'READY') {
      record(
        '실습 환경 준비 완료',
        preparing && `${Math.round((Date.parse(e.at) - Date.parse(preparing)) / 1000)}초`,
      )
    } else if (e.toStatus === 'TERMINATING' && e.fromStatus !== 'READY') {
      // 준비 중 종료. 시스템이면 생성 실패라 뒤의 FAILED로 보여 준다
      if (e.actor === 'LEARNER') record('준비 중에 실습 종료')
      else if (e.actor === 'ADMIN') record('관리자가 실습 종료')
    } else if (e.toStatus === 'TERMINATING') {
      record(
        e.actor === 'LEARNER'
          ? '실습 종료'
          : e.actor === 'ADMIN'
            ? '관리자가 실습 종료'
            : lab.endReason === 'POD_LOST'
              ? '실습 환경 오류로 실습 종료'
              : lab.endReason === 'IDLE'
                ? `${lab.completedAt ? '완료 뒤 ' : ''}입력이 없어 실습 종료`
                : '실습 종료',
      )
    } else if (e.toStatus === 'FAILED') record('실습 환경을 만들지 못함')
  })
  // 상태 기록이 생기기 전(ADR 026, V13) 세션은 시작만 세션 시각으로
  if (events.length === 0 && lab.createdAt)
    records.push({ key: 'start', at: lab.createdAt, title: '실습 시작', milestone: true })
  if (lab.solutionViewedAt)
    records.push({
      key: 'solution',
      at: lab.solutionViewedAt,
      title: '해답 열람',
      stage: 'DEFENSE',
    })
  if (lab.completedAt)
    records.push({
      key: 'completed',
      at: lab.completedAt,
      title: '실습 완료',
      stage: 'DEFENSE',
      milestone: true,
    })
  // labRecords는 최근 순이라 뒤집어 합친다. 같은 시각이면 넣은 순서를 지킨다
  records.push(...labRecords(verifications, hints, redeploys).reverse())
  return records.sort((a, b) => a.at.localeCompare(b.at))
}

export type RecordSection = { stage?: LabStage; skipped?: boolean; records: LabRecord[] }

/**
 * 세션 기록을 학습 단계로 나눈다. 단계가 없는 줄(상태 변경)은 앞 줄의 단계를 따르고,
 * 처음 단계가 나오기 전 줄(시작, 준비)은 단계 없이 둔다. 공격을 건너뛰었으면 시각이 없어 빈 공격 단계로 표시한다
 */
export function recordSections(records: LabRecord[], attackSkipped: boolean): RecordSection[] {
  const sections: RecordSection[] = []
  for (const record of records) {
    const current = sections.at(-1)
    const stage = record.stage ?? current?.stage
    if (!current || stage !== current.stage) {
      if (stage === 'DEFENSE' && attackSkipped && !sections.some((s) => s.stage === 'ATTACK'))
        sections.push({ stage: 'ATTACK', skipped: true, records: [] })
      sections.push({ stage, records: [record] })
    } else current.records.push(record)
  }
  return sections
}

/** 방어 검증 FAIL 수. 이 수가 문제의 최대 시도 횟수만큼 쌓이면 해답이 열린다(ADR 025) */
export const defenseFails = (verifications?: Pick<VerificationResponse, 'type' | 'status'>[]) =>
  verifications?.filter((v) => v.type === 'DEFENSE' && v.status === 'FAIL').length ?? 0

/** 방어 검증 요청 전 확인 창의 안내(ADR 035): 이번이 몇 번째인지와 해답까지 남은 실패 */
export function defenseRequestNotice(
  lab: Pick<
    LabSessionResponse,
    | 'defenseAttempts'
    | 'maxDefenseAttempts'
    | 'solutionAvailable'
    | 'solutionViewedAt'
    | 'completedAt'
  >,
  fails: number,
): string {
  const order = `${lab.defenseAttempts + 1}번째 방어 검증이에요.`
  if (lab.completedAt) return `${order} 이미 완료한 실습이라 결과는 바뀌지 않아요.`
  if (lab.solutionViewedAt) return `${order} 해답을 본 뒤라 통과하면 '해답 확인 후 PASS'로 남아요.`
  if (lab.solutionAvailable) return `${order} 해답을 볼 수 있어요. 해답은 [기록]에서 열어요.`
  const left = Math.max(lab.maxDefenseAttempts - fails, 0)
  return `${order} 앞으로 ${left}번 더 실패하면 해답을 볼 수 있어요.`
}

/** 목적격 조사. 마지막 글자가 한글이면 받침으로 고르고, 아니면 둘 다 적는다 */
export function objectParticle(word: string): '을' | '를' | '을(를)' {
  const code = word.trim().charCodeAt(word.trim().length - 1) - 0xac00
  if (code < 0 || code > 11171) return '을(를)'
  return code % 28 === 0 ? '를' : '을'
}

/**
 * 실습 완료 화면의 요약(ADR 035, 시안 `lab/09-complete`). 시작부터 완료까지 걸린 분, 공격 검증 PASS 시각(기록이 없으면 null),
 * 첫 방어 PASS까지 몇 번째였는지(PASS·FAIL만 셈, ADR 025), 재배포 수(서비스 초기화 제외), 마지막 방어 PASS의 메시지
 */
export function completeSummary(
  lab: Pick<LabSessionResponse, 'createdAt' | 'completedAt'>,
  verifications: Pick<
    VerificationResponse,
    'type' | 'status' | 'startedAt' | 'finishedAt' | 'message' | 'afterSolution'
  >[],
  redeploys: Pick<RedeployResponse, 'kind'>[],
) {
  const oldest = [...verifications].sort(
    (a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt),
  )
  const counted = oldest.filter(
    (v) => v.type === 'DEFENSE' && (v.status === 'PASS' || v.status === 'FAIL'),
  )
  const firstPass = counted.findIndex((v) => v.status === 'PASS')
  const pass = counted[firstPass]
  const attack = oldest.find((v) => v.type === 'ATTACK' && v.status === 'PASS')
  const end = lab.completedAt ? Date.parse(lab.completedAt) : Date.parse(lab.createdAt)
  return {
    minutes: Math.max(1, Math.floor((end - Date.parse(lab.createdAt)) / 60_000)),
    attackPassedAt: attack?.finishedAt ?? null,
    defenseTries: firstPass + 1,
    redeploys: redeploys.filter((r) => r.kind === 'REDEPLOY').length,
    message: pass?.message ?? null,
    afterSolution: pass?.afterSolution ?? false,
  }
}

/**
 * 공격 대상 주소창에 입력한 값을 경로로(ADR 035). 호스트는 고정이라 주소를 통째로 붙여 넣으면 경로·질의·조각만 쓴다.
 * `/`로 시작하지 않으면 붙인다
 */
export function targetPath(input: string): string {
  const value = input.trim()
  if (/^https?:\/\//i.test(value)) {
    const url = new URL(value)
    return url.pathname + url.search + url.hash
  }
  return value.startsWith('/') ? value : `/${value}`
}

/** 공격 대상에서 이 화면이 지나간 경로들. 뒤로·앞으로에 쓴다 */
export type TargetHistory = { paths: string[]; index: number }

export const targetHistoryStart = (path: string): TargetHistory => ({ paths: [path], index: 0 })

/**
 * 새로 간 경로. 지금 경로와 같으면(다시 불러오기, 뒤로 간 곳을 다시 읽음) 그대로 두고,
 * 다르면 브라우저처럼 앞쪽 기록을 지우고 쌓는다
 */
export function targetHistoryVisit(history: TargetHistory, path: string): TargetHistory {
  if (history.paths[history.index] === path) return history
  const paths = [...history.paths.slice(0, history.index + 1), path]
  return { paths, index: paths.length - 1 }
}

/** 뒤로(-1)·앞으로(1). 끝이면 그대로 */
export function targetHistoryMove(history: TargetHistory, step: -1 | 1): TargetHistory {
  const index = history.index + step
  return index < 0 || index >= history.paths.length ? history : { ...history, index }
}
