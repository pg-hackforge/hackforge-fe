import { ws } from 'msw'

import type {
  HintResponse,
  LabEventResponse,
  LabSessionPageResponse,
  LabSessionResponse,
  LabStage,
  RedeployResponse,
  VerificationResponse,
} from '@/api/generated/types.gen'

import { LAB_CHALLENGE, listChallenges } from './challenges'
import { loadScenario, saveScenario, type Scenario } from './scenario'

export const LAB_ID = 42

/** mock 공격 대상. 실제로는 Pod 안 문제 서비스(ADR 022). 문제 화면 모양만 흉내 낸다 */
const TARGET_PAGE = `<!doctype html><html lang="ko"><meta charset="utf-8"><title>회원 로그인</title>
<body style="font-family:sans-serif;display:grid;place-items:center;height:100vh;margin:0;background:#fff;color:#111">
<form style="width:360px" onsubmit="event.preventDefault();document.getElementById('m').textContent='아이디 또는 비밀번호가 맞지 않습니다'">
<h1 style="font-size:24px">회원 로그인</h1>
<label>아이디<br><input style="width:100%;padding:10px;margin:6px 0 14px;box-sizing:border-box"></label>
<label>비밀번호<br><input type="password" style="width:100%;padding:10px;margin:6px 0 14px;box-sizing:border-box"></label>
<button style="width:100%;padding:12px;background:#111;color:#fff;border:0;border-radius:6px">로그인</button>
<p id="m" style="color:#666;font-size:14px"></p></form></body></html>`

export const MOCK_TARGET_URL = `data:text/html;charset=utf-8,${encodeURIComponent(TARGET_PAGE)}`

type LabState = Scenario['lab']

/** 진행 중으로 보는 시나리오(현재 세션 API가 반환함) */
export const ACTIVE_LABS: LabState[] = [
  'CREATING',
  'INITIALIZING',
  'READY',
  'defense',
  'idle-warning',
  'terminating',
]

/** 시나리오의 세션 응답. 시작한 뒤(없음)는 준비 완료로 본다 */
export function labOf(state: LabState, progress = progressOf(state)): LabSessionResponse {
  const now = Date.now()
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString()
  let status: LabSessionResponse['status'] =
    state === 'CREATING' || state === 'INITIALIZING' || state === 'FAILED'
      ? state
      : state === 'ended-user' || state === 'ended-admin'
        ? 'DELETED'
        : state === 'terminating'
          ? 'TERMINATING'
          : 'READY'
  // 실습 환경 다시 만들기: 잠시 준비 단계를 거쳐 다시 READY
  const since = progress.recreateAt ? now - progress.recreateAt : Infinity
  if (status === 'READY' && since < RECREATE_MS)
    status = since < RECREATE_MS / 2 ? 'CREATING' : 'INITIALIZING'
  const ready = status === 'READY'
  const deadline = state === 'idle-warning' ? 3 : 30
  const defense = progress.verifications.filter((v) => v.type === 'DEFENSE')
  const failed = defense.filter((v) => v.status === 'FAIL').length
  // 완료 뒤 입력이 없으면 5분 뒤 종료, [계속하기]를 누르면 평소처럼 30분(ADR 025)
  const completedAt = progress.completedAt ? Date.parse(progress.completedAt) : null
  const idleDeadline =
    completedAt && !progress.continued
      ? new Date(completedAt + 5 * 60_000).toISOString()
      : at(deadline)
  const idleWarningAt =
    completedAt && !progress.continued ? progress.completedAt! : at(deadline - 5)
  return {
    id: LAB_ID,
    challengeId: LAB_CHALLENGE.id,
    challengeTitle: LAB_CHALLENGE.title,
    status,
    prepStep: status === 'CREATING' ? 'SPACE' : status === 'INITIALIZING' ? 'LOADING' : null,
    retrying: false,
    targetUrl: ready ? MOCK_TARGET_URL : null,
    stage: progress.stage,
    attackSkipped: progress.attackSkipped,
    attackHintsRevealed: progress.hints.filter((h) => h.stage === 'ATTACK').length,
    defenseHintsRevealed: progress.hints.filter((h) => h.stage === 'DEFENSE').length,
    defenseAttempts: defense.filter((v) => v.status === 'PASS' || v.status === 'FAIL').length,
    maxDefenseAttempts: MAX_DEFENSE_ATTEMPTS,
    // 최대 횟수만큼 실패했거나 실습을 완료하면(ADR 036)
    solutionAvailable: failed >= MAX_DEFENSE_ATTEMPTS || !!progress.completedAt,
    solutionViewedAt: progress.solutionViewedAt ?? null,
    completedAt: progress.completedAt ?? null,
    endReason:
      state === 'ended-admin'
        ? 'ADMIN'
        : state === 'ended-user' || state === 'terminating'
          ? 'USER'
          : null,
    createdAt: at(-1),
    readyAt: ready ? at(-1) : null,
    endedAt: status === 'DELETED' ? at(0) : null,
    idleDeadline: ready ? idleDeadline : null,
    idleWarningAt: ready ? idleWarningAt : null,
  }
}

/** 실습 중 진행: 단계, 연 힌트, 검증. 검증은 `doneAt`이 지나면 결과가 나온다 */
export type MockProgress = {
  stage: LabStage
  attackSkipped: boolean
  hints: HintResponse[]
  verifications: (VerificationResponse & { doneAt: number })[]
  /** 재배포와 서비스 초기화. `doneAt`이 지나면 결과가 나온다 */
  redeploys: (RedeployResponse & { doneAt: number })[]
  /** 학습자가 고친 파일 내용(경로별). 없으면 원본 */
  files: Record<string, string>
  /** 실습 환경 다시 만들기를 요청한 시각 */
  recreateAt?: number
  /** 해답을 처음 연 시각 */
  solutionViewedAt?: string
  /** 첫 방어 검증 PASS 시각(실습 완료) */
  completedAt?: string
  /** 완료 뒤 [계속하기]를 눌러 30분 기준으로 돌아갔는지 */
  continued?: boolean
}

/** mock 문제의 최대 방어 검증 시도 횟수. 해답까지 빨리 보려고 실제(5)보다 적게 둔다 */
const MAX_DEFENSE_ATTEMPTS = 3

const progressOf = (state: LabState, saved?: Partial<MockProgress>): MockProgress => ({
  stage: state === 'defense' ? 'DEFENSE' : 'ATTACK',
  attackSkipped: false,
  hints: [],
  verifications: [],
  redeploys: [],
  files: {},
  ...saved,
})

/** 화면 테스트에서는 바로, 브라우저에서는 2초 뒤 결과 */
const TEST = import.meta.env.MODE === 'test'
const VERIFY_MS = TEST ? 0 : 2_000
const REDEPLOY_MS = TEST ? 0 : 3_000
const RECREATE_MS = TEST ? 0 : 6_000

export const ATTACK_HINTS = [
  '로그인 폼에 넣은 **아이디**가 서버에서 어떻게 쓰이는지 생각해 봐요.',
  '`web/src/index.php`에서 로그인 쿼리를 만드는 줄을 찾아봐요.',
  '아이디 칸에서 문자열을 일찍 닫고, 뒤에 붙는 비밀번호 조건이 무시되게 해 봐요.',
]

/** 지금 진행을 읽고, 시간이 된 검증은 결과를 정해 저장한다 */
export function settleProgress(): MockProgress {
  const scenario = loadScenario()
  const progress = progressOf(scenario.lab, scenario.progress)
  const result = scenario.verify ?? 'PASS'
  for (const r of progress.redeploys) {
    if (r.status !== 'RUNNING' || r.doneAt > Date.now()) continue
    // 서비스 초기화는 늘 성공, 재배포는 mock 패널에서 고른 결과
    const status = r.kind === 'RESET' ? 'SUCCESS' : (scenario.redeploy ?? 'SUCCESS')
    Object.assign(r, {
      status,
      message: {
        SUCCESS: '모든 서비스가 정상이에요',
        FAIL: 'web 빌드에 실패했어요. 빌드 로그를 확인해 주세요',
        ERROR: '재배포를 실행하지 못했어요. 다시 시도해 주세요',
      }[status],
      log: status === 'ERROR' ? null : status === 'SUCCESS' ? BUILD_LOG_OK : BUILD_LOG_FAIL,
      durationMs: status === 'ERROR' ? null : 4_100,
      finishedAt: new Date().toISOString(),
    })
  }
  for (const v of progress.verifications) {
    if (v.status !== 'RUNNING' || v.doneAt > Date.now()) continue
    if (v.type === 'DEFENSE') {
      settleDefense(v, scenario.defense ?? 'PASS', progress)
      continue
    }
    Object.assign(v, {
      status: result,
      message: {
        PASS: 'admin으로 로그인함',
        FAIL: '관리자로 로그인하지 못했어요',
        ERROR: '검증 스크립트를 실행하지 못했어요',
      }[result],
      durationMs: result === 'ERROR' ? null : 3_400,
      finishedAt: new Date().toISOString(),
    })
    if (result === 'PASS' && progress.stage === 'ATTACK') progress.stage = 'DEFENSE'
  }
  saveScenario({ ...scenario, progress })
  return progress
}

export function saveProgress(progress: MockProgress) {
  saveScenario({ ...loadScenario(), progress })
}

export function startRedeploy(
  progress: MockProgress,
  kind: RedeployResponse['kind'],
): RedeployResponse {
  const now = Date.now()
  const redeploy = {
    id: progress.redeploys.length + 1,
    kind,
    status: 'RUNNING' as const,
    message: null,
    log: null,
    durationMs: null,
    startedAt: new Date(now).toISOString(),
    finishedAt: null,
    doneAt: now + REDEPLOY_MS,
  }
  progress.redeploys.push(redeploy)
  saveProgress(progress)
  return publicRedeploy(redeploy, false)
}

/** 응답에는 mock 전용 `doneAt`을 넣지 않는다. 빌드 로그는 한 건 조회에서만 */
export function publicRedeploy(
  stored: MockProgress['redeploys'][number],
  withLog: boolean,
): RedeployResponse {
  const { doneAt, ...redeploy } = stored
  void doneAt
  return { ...redeploy, log: withLog ? redeploy.log : null }
}

/** 실행 중인 검증이나 재배포·초기화가 있으면 새 작업을 받지 않는다(ADR 024) */
export const jobRunning = (progress: MockProgress) =>
  progress.verifications.some((v) => v.status === 'RUNNING') ||
  progress.redeploys.some((r) => r.status === 'RUNNING')

const BUILD_LOG_OK = `#1 [web internal] load build definition from Dockerfile
#1 DONE 0.0s
#2 [web 1/3] FROM hackforge/sqli-login-web-base
#2 CACHED
#3 [web 2/3] COPY src/ /var/www/html/
#3 DONE 0.1s
#4 [web 3/3] RUN php -l /var/www/html/index.php
#4 0.312 No syntax errors detected in /var/www/html/index.php
#4 DONE 0.4s
#5 [web] exporting to image
#5 DONE 0.2s
 Container app-db-1  Running
 Container app-web-1  Recreated
 Container app-web-1  Started
 Container app-web-1  Healthy
`

const BUILD_LOG_FAIL = `#1 [web internal] load build definition from Dockerfile
#1 DONE 0.0s
#2 [web 1/3] FROM hackforge/sqli-login-web-base
#2 CACHED
#3 [web 2/3] COPY src/ /var/www/html/
#3 DONE 0.1s
#4 [web 3/3] RUN php -l /var/www/html/index.php
#4 0.298 PHP Parse error:  syntax error, unexpected token "}" in /var/www/html/index.php on line 12
#4 ERROR: process "/bin/sh -c php -l /var/www/html/index.php" did not complete successfully: exit code: 255
failed to solve: process "/bin/sh -c php -l /var/www/html/index.php" did not complete successfully: exit code: 255
`

/** 방어 검증 결과: 보안 테스트(공격이 막혔나)와 기능 테스트(정상 기능이 되나) */
function settleDefense(
  v: MockProgress['verifications'][number],
  result: NonNullable<Scenario['defense']>,
  progress: MockProgress,
) {
  const now = new Date().toISOString()
  if (result === 'ERROR') {
    Object.assign(v, { status: 'ERROR', message: '검증을 실행하지 못했어요', finishedAt: now })
    return
  }
  const secure = result !== 'FAIL-security'
  const working = result !== 'FAIL-functional'
  Object.assign(v, {
    status: secure && working ? 'PASS' : 'FAIL',
    message:
      secure && working
        ? '공격이 모두 막히고 정상 기능이 동작해요'
        : secure
          ? '정상 기능이 동작하지 않아요'
          : '공격이 아직 통해요',
    securityPassed: secure,
    functionalPassed: working,
    securityMessage: secure ? null : '관리자 계정으로 로그인됨(mock)',
    functionalMessage: working ? null : 'guest 로그인이 실패했어요',
    durationMs: 6_200,
    finishedAt: now,
  })
  if (secure && working && !progress.completedAt) progress.completedAt = now
}

export const DEFENSE_HINTS = [
  '공격이 통한 까닭은 **입력이 쿼리 문장의 일부가 되기** 때문이에요.',
  '`web/src/index.php`에서 사용자 입력이 쿼리에 들어가는 곳을 찾아봐요.',
  '입력을 문장에 붙이지 말고 값으로만 넘기는 방식(prepared statement)으로 바꿔 봐요.',
]

/** mock 해답. 화면 확인용 일반 설명이고 실제 문제의 해답이 아니다 */
export const MOCK_SOLUTION = `## 공격 방법

mock 해답이에요. 화면 확인용 문구이고, 실제 문제의 해답은 문제 저장소에만 있어요.

## 고치는 방법

1. 취약한 코드가 있는 파일과 줄을 짚어요.
2. 고친 코드를 보여 줘요.

\`\`\`php
// 고친 코드 예시(mock)
\`\`\`
`

export function startVerification(
  progress: MockProgress,
  type: VerificationResponse['type'],
): VerificationResponse {
  const now = Date.now()
  const defense = type === 'DEFENSE'
  const verification = {
    id: progress.verifications.length + 1,
    type,
    status: 'RUNNING' as const,
    message: null,
    durationMs: null,
    securityPassed: null,
    functionalPassed: null,
    securityMessage: null,
    functionalMessage: null,
    defenseHintsRevealed: defense
      ? progress.hints.filter((h) => h.stage === 'DEFENSE').length
      : null,
    afterSolution: defense ? !!progress.solutionViewedAt : null,
    startedAt: new Date(now).toISOString(),
    finishedAt: null,
    doneAt: now + VERIFY_MS,
  }
  progress.verifications.push(verification)
  saveProgress(progress)
  return publicVerification(verification)
}

/** 응답에는 mock 전용 `doneAt`을 넣지 않는다 */
export function publicVerification(
  stored: MockProgress['verifications'][number],
): VerificationResponse {
  const { doneAt, ...verification } = stored
  void doneAt
  return verification
}

const PROMPT = '/app # '

/** mock 셸의 답. 학습자가 흔히 치는 명령만 흉내 낸다 */
function answer(line: string): string {
  const command = line.trim()
  if (!command) return ''
  if (command === 'ls' || command.startsWith('ls ')) return 'compose.yaml  db  web\r\n'
  if (command.startsWith('docker compose ps'))
    return 'NAME        SERVICE   STATUS\r\napp-db-1    db        running (healthy)\r\napp-web-1   web       running (healthy)\r\n'
  if (command === 'pwd') return '/app\r\n'
  if (command === 'whoami') return 'root\r\n'
  return `sh: ${command.split(' ')[0]}: mock 셸에서는 이 명령을 흉내 내지 않아요\r\n`
}

/**
 * 웹 터미널 mock(ADR 022 메시지 형식). binary는 셸 입력·출력, text는 resize 제어.
 * 한 줄을 모아 Enter에 답하고, 입력은 그대로 되돌려 보낸다(TTY 에코)
 */
export const terminalHandler = ws
  .link('ws://*/api/labs/:id/terminal')
  .addEventListener('connection', ({ client }) => {
    const encoder = new TextEncoder()
    const decoder = new TextDecoder()
    const send = (text: string) => client.send(encoder.encode(text))
    let line = ''
    send(`mock 셸이에요. ls, pwd, docker compose ps를 흉내 내요.\r\n${PROMPT}`)
    client.addEventListener('message', (event) => {
      if (typeof event.data === 'string') return // resize
      const input =
        event.data instanceof ArrayBuffer
          ? decoder.decode(event.data)
          : decoder.decode(event.data as Uint8Array)
      for (const ch of input) {
        if (ch === '\r') {
          send(`\r\n${answer(line)}${PROMPT}`)
          line = ''
        } else if (ch === '\u007f') {
          if (line) {
            line = line.slice(0, -1)
            send('\b \b')
          }
        } else {
          line += ch
          send(ch)
        }
      }
    })
  })

/**
 * 내 실습 기록(`GET /api/labs`). 진행 중인 시나리오 세션과, 내 상태가 완료·끝내지 못함인 문제의 지난 세션.
 * 최근 시작 순
 */
export function myLabs(): LabSessionPageResponse {
  const { lab, progress } = loadScenario()
  const day = 24 * 60 * 60_000
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
  const past = (
    challenge: { id: number; title: string },
    index: number,
    end: Partial<LabSessionResponse>,
  ): LabSessionResponse => ({
    ...labOf('ended-user'),
    id: LAB_ID - 1 - index,
    challengeId: challenge.id,
    challengeTitle: challenge.title,
    stage: 'DEFENSE',
    createdAt: ago((index + 1) * day),
    readyAt: ago((index + 1) * day),
    endedAt: ago((index + 1) * day - 40 * 60_000),
    ...end,
  })
  const completed = listChallenges(new URLSearchParams('myStatus=COMPLETED')).items
  const unfinished = listChallenges(new URLSearchParams('myStatus=UNFINISHED')).items.filter(
    (c) => c.id !== LAB_CHALLENGE.id,
  )
  const items = [
    ...(ACTIVE_LABS.includes(lab) ? [labOf(lab, progressOf(lab, progress))] : []),
    past(completed[0], 0, {
      endReason: 'IDLE',
      completedAt: ago(day - 30 * 60_000),
      defenseAttempts: 2,
    }),
    past(unfinished[0], 1, { endReason: 'IDLE', defenseAttempts: 3 }),
    past(completed[1], 2, {
      endReason: 'USER',
      completedAt: ago(3 * day - 32 * 60_000),
      solutionViewedAt: ago(3 * day - 27 * 60_000),
      defenseAttempts: 6,
    }),
    past(unfinished[1], 3, { endReason: 'ADMIN', stage: 'ATTACK' }),
    past(unfinished[2] ?? unfinished[0], 4, {
      status: 'FAILED',
      endReason: null,
      stage: 'ATTACK',
      readyAt: null,
      endedAt: ago(5 * day - 4 * 60_000),
    }),
  ]
  return { items, page: 1, size: 20, totalItems: items.length, totalPages: 1 }
}

/** 세션 하나의 상태 기록. 종료 주체는 종료 사유로 정한다 */
export function eventsOf(lab: LabSessionResponse): LabEventResponse[] {
  const start = Date.parse(lab.createdAt)
  const at = (seconds: number) => new Date(start + seconds * 1000).toISOString()
  const events: LabEventResponse[] = [
    { fromStatus: null, toStatus: 'CREATING', actor: 'LEARNER', at: at(0) },
    { fromStatus: 'CREATING', toStatus: 'INITIALIZING', actor: 'SYSTEM', at: at(10) },
  ]
  if (lab.status === 'FAILED')
    return [
      ...events,
      { fromStatus: 'INITIALIZING', toStatus: 'TERMINATING', actor: 'SYSTEM', at: at(230) },
      { fromStatus: 'TERMINATING', toStatus: 'FAILED', actor: 'SYSTEM', at: at(240) },
    ]
  if (lab.status === 'CREATING') return events.slice(0, 1)
  if (lab.status === 'INITIALIZING') return events
  events.push({ fromStatus: 'INITIALIZING', toStatus: 'READY', actor: 'SYSTEM', at: at(38) })
  if (!lab.endedAt) return events
  const end = Date.parse(lab.endedAt)
  const actor =
    lab.endReason === 'USER' ? 'LEARNER' : lab.endReason === 'ADMIN' ? 'ADMIN' : 'SYSTEM'
  return [
    ...events,
    {
      fromStatus: 'READY',
      toStatus: 'TERMINATING',
      actor,
      at: new Date(end - 20_000).toISOString(),
    },
    { fromStatus: 'TERMINATING', toStatus: 'DELETED', actor: 'SYSTEM', at: lab.endedAt },
  ]
}

/**
 * 지난 세션 하나의 기록(내 실습 기록). `myLabs`의 지난 세션에 맞춰 공격 검증, 힌트, 재배포, 방어 검증을 만든다.
 * 진행 중 세션은 시나리오 진행을 쓰므로 여기서 다루지 않는다
 */
export function pastRecord(
  id: number,
  lab = myLabs().items.find((l) => l.id === id && l.id !== LAB_ID),
) {
  if (!lab) return undefined
  const start = Date.parse(lab.createdAt)
  const iso = (ms: number) => new Date(ms).toISOString()
  const minute = 60_000
  const verifications: VerificationResponse[] = []
  const redeploys: RedeployResponse[] = []
  const hints: HintResponse[] = []
  const verify = (
    type: VerificationResponse['type'],
    startedAt: number,
    status: 'PASS' | 'FAIL',
    defense?: { secure: boolean },
  ) => {
    const ms = defense ? 6_200 : 3_400
    verifications.push({
      id: verifications.length + 1,
      type,
      status,
      message: defense
        ? status === 'PASS'
          ? '공격이 모두 막히고 정상 기능이 동작해요'
          : defense.secure
            ? '정상 기능이 동작하지 않아요'
            : '공격이 아직 통해요'
        : status === 'PASS'
          ? 'admin으로 로그인함'
          : '관리자로 로그인하지 못했어요',
      durationMs: ms,
      securityPassed: defense ? defense.secure : null,
      functionalPassed: defense ? status === 'PASS' || !defense.secure : null,
      securityMessage: defense && !defense.secure ? '관리자 계정으로 로그인됨(mock)' : null,
      functionalMessage:
        defense && defense.secure && status === 'FAIL' ? 'guest 로그인이 실패했어요' : null,
      defenseHintsRevealed: defense ? hints.filter((h) => h.stage === 'DEFENSE').length : null,
      afterSolution: defense
        ? !!lab.solutionViewedAt && Date.parse(lab.solutionViewedAt) < startedAt
        : null,
      startedAt: iso(startedAt),
      finishedAt: iso(startedAt + ms),
    })
  }
  if (lab.status !== 'FAILED') {
    hints.push({
      stage: 'ATTACK',
      position: 1,
      content: ATTACK_HINTS[0],
      revealedAt: iso(start + 3 * minute),
    })
    verify('ATTACK', start + 4 * minute, 'FAIL')
  }
  if (lab.stage === 'DEFENSE') {
    verify('ATTACK', start + 8 * minute, 'PASS')
    const n = lab.defenseAttempts
    // 마지막 방어 검증: 완료했으면 완료 시각에 끝나고, 아니면 종료 5분 전
    const last = lab.completedAt
      ? Date.parse(lab.completedAt) - 6_200
      : Date.parse(lab.endedAt!) - 5 * minute
    for (let i = 0; i < n; i++) {
      const at = last - (n - 1 - i) * 4 * minute
      if (i === 0)
        hints.push({
          stage: 'DEFENSE',
          position: 1,
          content: DEFENSE_HINTS[0],
          revealedAt: iso(at - 2 * minute),
        })
      redeploys.push({
        id: redeploys.length + 1,
        kind: 'REDEPLOY',
        status: 'SUCCESS',
        message: '모든 서비스가 정상이에요',
        log: null,
        durationMs: 4_100,
        startedAt: iso(at - minute),
        finishedAt: iso(at - minute + 4_100),
      })
      const pass = !!lab.completedAt && i === n - 1
      verify('DEFENSE', at, pass ? 'PASS' : 'FAIL', { secure: pass || i % 2 === 1 })
    }
  }
  // 목록 API처럼 최근 순
  return {
    lab,
    events: eventsOf(lab),
    verifications: verifications.reverse(),
    redeploys: redeploys.reverse(),
    hints,
  }
}
