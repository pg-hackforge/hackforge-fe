import { describe, expect, it } from 'vitest'

import {
  recordSections,
  targetHistoryMove,
  targetHistoryStart,
  targetHistoryVisit,
  targetPath,
  completeSummary,
  objectParticle,
  defenseFails,
  defenseRequestNotice,
  clampFontSize,
  endNotice,
  fileTree,
  formatRemaining,
  hintTitle,
  labPollInterval,
  labRecords,
  labResult,
  labSummary,
  sessionRecords,
  lineChanges,
  languageOf,
  readFontSize,
  terminalCloseNotice,
  terminalUrl,
} from './lab'

describe('실습 화면 로직', () => {
  it('준비 중에는 자주, 실습 중에는 가끔, 끝나면 조회하지 않음', () => {
    expect(labPollInterval('CREATING')).toBe(2_500)
    expect(labPollInterval('TERMINATING')).toBe(2_500)
    expect(labPollInterval('READY')).toBe(10_000)
    expect(labPollInterval('DELETED')).toBe(false)
    expect(labPollInterval('FAILED')).toBe(false)
  })

  it('남은 시간은 분:초, 음수는 0:00', () => {
    expect(formatRemaining(27 * 60_000 + 40_000)).toBe('27:40')
    expect(formatRemaining(59_001)).toBe('1:00')
    expect(formatRemaining(-5)).toBe('0:00')
  })

  it('종료 사유별 안내. 완료 뒤 입력 없음은 완료로', () => {
    expect(endNotice({ status: 'DELETED', endReason: 'ADMIN', completedAt: null })[0]).toBe(
      '관리자가 실습을 종료했어요',
    )
    expect(
      endNotice({ status: 'DELETED', endReason: 'IDLE', completedAt: '2026-11-22T10:00:00Z' })[0],
    ).toBe('실습을 완료했어요')
    expect(endNotice({ status: 'DELETED', endReason: 'IDLE', completedAt: null })[0]).toBe(
      '입력이 없어 실습이 끝났어요',
    )
    expect(endNotice({ status: 'FAILED', endReason: null, completedAt: null })[0]).toBe(
      '실습 환경을 만들지 못했어요',
    )
  })

  it('터미널 주소와 닫힌 이유', () => {
    expect(terminalUrl(42, { protocol: 'http:', host: 'localhost:5173' })).toBe(
      'ws://localhost:5173/api/labs/42/terminal',
    )
    expect(terminalUrl(42, { protocol: 'https:', host: 'hf.example' })).toBe(
      'wss://hf.example/api/labs/42/terminal',
    )
    expect(terminalCloseNotice(4410).retry).toBe(false)
    expect(terminalCloseNotice(1006)).toEqual({ text: '터미널 연결이 끊겼어요.', retry: true })
  })

  it('글자 크기는 11~20, 저장값이 없거나 이상하면 13', () => {
    expect(clampFontSize(9)).toBe(11)
    expect(clampFontSize(24)).toBe(20)
    expect(readFontSize(null)).toBe(13)
    expect(readFontSize('abc')).toBe(13)
    expect(readFontSize('16')).toBe(16)
    expect(readFontSize('99')).toBe(20)
  })

  it('힌트 이름: 공격 힌트는 순서마다 무엇을 알려 주는지', () => {
    expect(hintTitle('ATTACK', 1)).toBe('공격 힌트 1 · 방향')
    expect(hintTitle('ATTACK', 3)).toBe('공격 힌트 3 · 공격 방법')
    expect(hintTitle('DEFENSE', 2)).toBe('방어 힌트 2 · 위치')
    expect(hintTitle('DEFENSE', 3)).toBe('방어 힌트 3 · 고치는 방법')
  })

  it('기록은 검증과 힌트를 최근 순으로, 방어 검증은 번호', () => {
    const v = (
      id: number,
      type: 'ATTACK' | 'DEFENSE',
      status: 'PASS' | 'FAIL' | 'RUNNING',
      at: string,
    ) => ({
      id,
      type,
      status,
      message: status === 'RUNNING' ? null : `m${id}`,
      durationMs: status === 'RUNNING' ? null : 3_200,
      startedAt: at,
      finishedAt: null,
      securityPassed: null,
      functionalPassed: null,
      securityMessage: null,
      functionalMessage: null,
      defenseHintsRevealed: null,
      afterSolution: null,
    })
    const records = labRecords(
      [
        v(3, 'DEFENSE', 'RUNNING', '2026-11-23T05:20:00Z'),
        v(2, 'DEFENSE', 'FAIL', '2026-11-23T05:10:00Z'),
        v(1, 'ATTACK', 'PASS', '2026-11-23T05:00:00Z'),
      ],
      [{ stage: 'ATTACK', position: 1, content: '', revealedAt: '2026-11-23T04:55:00Z' }],
    )
    expect(records.map((r) => r.title)).toEqual([
      '방어 검증 02',
      '방어 검증 01',
      '공격 검증',
      '공격 힌트 1 · 방향 열람',
    ])
    expect(records[0]).toMatchObject({ status: 'RUNNING', detail: '검증 중' })
    expect(records[2]).toMatchObject({ status: 'PASS', detail: 'm1 · 3.2초' })
  })

  it('파일 목록은 폴더 먼저, 이름순 트리', () => {
    const entry = (path: string) => ({
      path,
      size: 1,
      readOnly: false,
      openable: true,
      modified: false,
    })
    const tree = fileTree([
      entry('web/src/index.php'),
      entry('compose.yaml'),
      entry('db/init.sql'),
      entry('web/Dockerfile'),
    ])
    expect(tree.map((n) => `${'  '.repeat(n.depth)}${n.name}${n.entry ? '' : '/'}`)).toEqual([
      'db/',
      '  init.sql',
      'web/',
      '  src/',
      '    index.php',
      '  Dockerfile',
      'compose.yaml',
    ])
    expect(tree[4]).toMatchObject({ path: 'web/src/index.php' })
  })

  it('확장자와 파일 이름으로 편집기 언어', () => {
    expect(languageOf('web/src/index.php')).toBe('php')
    expect(languageOf('web/Dockerfile')).toBe('dockerfile')
    expect(languageOf('web/Dockerfile.base')).toBe('dockerfile')
    expect(languageOf('compose.yaml')).toBe('yaml')
    expect(languageOf('db/init.sql')).toBe('sql')
    expect(languageOf('README')).toBe('plaintext')
  })

  it('기록에 재배포와 서비스 초기화도 넣고, 성공은 판정 표시 없음', () => {
    const redeploy = (
      id: number,
      kind: 'REDEPLOY' | 'RESET',
      status: 'SUCCESS' | 'FAIL',
      at: string,
    ) => ({
      id,
      kind,
      status,
      message: status === 'SUCCESS' ? '모든 서비스가 정상이에요' : '빌드에 실패했어요',
      log: null,
      durationMs: 4_100,
      startedAt: at,
      finishedAt: at,
    })
    const records = labRecords(
      [],
      [],
      [
        redeploy(2, 'RESET', 'SUCCESS', '2026-11-23T05:30:00Z'),
        redeploy(1, 'REDEPLOY', 'FAIL', '2026-11-23T05:20:00Z'),
      ],
    )
    expect(records.map((r) => [r.title, r.status])).toEqual([
      ['서비스 초기화', undefined],
      ['재배포', 'FAIL'],
    ])
    expect(records[1].detail).toBe('빌드에 실패했어요 · 4.1초')
  })

  it('원본과 줄 비교: 더한 줄, 바뀐 줄, 지운 자리와 수', () => {
    const original = ['a', 'b', 'c', 'd', 'e'].join('\n')
    // b를 고치고, c 뒤에 두 줄을 더하고, e를 지움
    const current = ['a', 'B', 'c', 'x', 'y', 'd'].join('\n')
    expect(lineChanges(original, current)).toEqual({
      added: 3,
      removed: 2,
      lines: [
        { line: 2, kind: 'modified' },
        { line: 4, kind: 'added' },
        { line: 5, kind: 'added' },
        { line: 6, kind: 'deleted' },
      ],
    })
    expect(lineChanges(original, original)).toEqual({ added: 0, removed: 0, lines: [] })
  })

  it('원본이 없는 파일은 모든 줄이 더한 줄', () => {
    expect(lineChanges(null, 'x\ny')).toEqual({
      added: 2,
      removed: 0,
      lines: [
        { line: 1, kind: 'added' },
        { line: 2, kind: 'added' },
      ],
    })
  })

  it('해답을 본 뒤의 방어 검증은 기록에 해답 확인 후', () => {
    const records = labRecords(
      [
        {
          id: 1,
          type: 'DEFENSE',
          status: 'PASS',
          message: '공격이 모두 막히고 정상 기능이 동작해요',
          durationMs: 2_000,
          startedAt: '2026-11-24T05:00:00Z',
          finishedAt: '2026-11-24T05:00:02Z',
          securityPassed: true,
          functionalPassed: true,
          securityMessage: null,
          functionalMessage: null,
          defenseHintsRevealed: 1,
          afterSolution: true,
        },
      ],
      [],
    )
    expect(records[0]).toMatchObject({
      title: '방어 검증 01',
      detail: '해답 확인 후 · 공격이 모두 막히고 정상 기능이 동작해요 · 2.0초',
    })
  })

  it('세션 하나의 결과: 진행 중, 완료, 끝내지 못함과 그 이유', () => {
    const lab = {
      status: 'DELETED' as const,
      endReason: 'IDLE' as const,
      completedAt: null,
      solutionViewedAt: null,
    }
    expect(labResult({ ...lab, status: 'READY', endReason: null })).toEqual({
      label: '진행 중',
      tone: 'active',
    })
    expect(labResult({ ...lab, completedAt: '2026-11-24T05:00:00Z' })).toEqual({
      label: '완료',
      tone: 'pass',
    })
    expect(
      labResult({
        ...lab,
        completedAt: '2026-11-24T05:00:00Z',
        solutionViewedAt: '2026-11-24T04:50:00Z',
      }),
    ).toEqual({ label: '해답 확인 후 완료', tone: 'pass' })
    // 완료한 뒤에 연 해답은 결과를 바꾸지 않는다(ADR 036)
    expect(
      labResult({
        ...lab,
        completedAt: '2026-11-24T05:00:00Z',
        solutionViewedAt: '2026-11-24T05:10:00Z',
      }),
    ).toEqual({ label: '완료', tone: 'pass' })
    expect(labResult(lab)).toEqual({ label: '끝내지 못함 · 입력 없음', tone: 'muted' })
    expect(labResult({ ...lab, endReason: 'ADMIN' }).label).toBe('끝내지 못함 · 관리자 종료')
    expect(labResult({ ...lab, status: 'FAILED', endReason: null }).label).toBe('생성 실패')
  })

  it('세션 하나의 진행 한 줄: 어디까지 했는지와 걸린 시간', () => {
    const lab = {
      status: 'DELETED' as const,
      endReason: 'IDLE' as const,
      stage: 'ATTACK' as const,
      attackSkipped: false,
      defenseAttempts: 0,
      createdAt: '2026-11-24T05:00:00Z',
      endedAt: '2026-11-24T05:12:30Z',
    }
    const now = Date.parse('2026-11-24T05:18:00Z')
    expect(labSummary(lab, now)).toBe('공격 단계 · 12분')
    expect(labSummary({ ...lab, stage: 'DEFENSE' }, now)).toBe('방어 단계 · 12분')
    expect(labSummary({ ...lab, stage: 'DEFENSE', defenseAttempts: 3 }, now)).toBe(
      '방어 검증 3번 · 12분',
    )
    expect(
      labSummary({ ...lab, stage: 'DEFENSE', attackSkipped: true, defenseAttempts: 2 }, now),
    ).toBe('공격 건너뜀 · 방어 검증 2번 · 12분')
    expect(labSummary({ ...lab, endedAt: '2026-11-24T06:05:00Z', stage: 'DEFENSE' }, now)).toBe(
      '방어 단계 · 1시간 5분',
    )
    expect(
      labSummary(
        {
          ...lab,
          status: 'READY',
          endReason: null,
          endedAt: null,
          stage: 'DEFENSE',
          defenseAttempts: 1,
        },
        now,
      ),
    ).toBe('방어 검증 1번 · 18분째')
    expect(labSummary({ ...lab, status: 'FAILED', endReason: null }, now)).toBe(
      '실습 환경을 만들지 못했어요',
    )
  })

  it('세션 하나의 기록: 상태 변경과 검증·힌트·재배포·완료·해답을 오래된 순으로', () => {
    const t = (m: number, s = 0) => new Date(Date.UTC(2026, 10, 24, 5, m, s)).toISOString()
    const lab = { endReason: 'IDLE' as const, completedAt: t(30), solutionViewedAt: t(20) }
    const events = [
      { fromStatus: null, toStatus: 'CREATING' as const, actor: 'LEARNER' as const, at: t(0) },
      {
        fromStatus: 'CREATING' as const,
        toStatus: 'INITIALIZING' as const,
        actor: 'SYSTEM' as const,
        at: t(0, 10),
      },
      {
        fromStatus: 'INITIALIZING' as const,
        toStatus: 'READY' as const,
        actor: 'SYSTEM' as const,
        at: t(0, 38),
      },
      {
        fromStatus: 'READY' as const,
        toStatus: 'CREATING' as const,
        actor: 'LEARNER' as const,
        at: t(10),
      },
      {
        fromStatus: 'CREATING' as const,
        toStatus: 'READY' as const,
        actor: 'SYSTEM' as const,
        at: t(10, 40),
      },
      {
        fromStatus: 'READY' as const,
        toStatus: 'TERMINATING' as const,
        actor: 'SYSTEM' as const,
        at: t(35),
      },
      {
        fromStatus: 'TERMINATING' as const,
        toStatus: 'DELETED' as const,
        actor: 'SYSTEM' as const,
        at: t(35, 20),
      },
    ]
    const hints = [{ stage: 'ATTACK' as const, position: 1, content: '', revealedAt: t(2) }]
    const records = sessionRecords(lab, events, [], hints, [])
    expect(records.map((r) => r.title)).toEqual([
      '실습 시작',
      '실습 환경 준비 완료',
      '공격 힌트 1 · 방향 열람',
      '실습 환경 다시 만들기',
      '실습 환경 준비 완료',
      '해답 열람',
      '실습 완료',
      '완료 뒤 입력이 없어 실습 종료',
    ])
    expect(records[1].detail).toBe('38초')
    expect(records[4].detail).toBe('40초')

    const ended = (
      actor: 'LEARNER' | 'ADMIN' | 'SYSTEM',
      endReason: 'USER' | 'ADMIN' | 'IDLE' | 'POD_LOST',
    ) =>
      sessionRecords(
        { endReason, completedAt: null, solutionViewedAt: null },
        [{ fromStatus: 'READY', toStatus: 'TERMINATING', actor, at: t(5) }],
        [],
        [],
        [],
      )[0].title
    expect(ended('LEARNER', 'USER')).toBe('실습 종료')
    expect(ended('ADMIN', 'ADMIN')).toBe('관리자가 실습 종료')
    expect(ended('SYSTEM', 'IDLE')).toBe('입력이 없어 실습 종료')
    expect(ended('SYSTEM', 'POD_LOST')).toBe('실습 환경 오류로 실습 종료')

    // 생성 실패: 정리 중 상태는 빼고 실패만
    expect(
      sessionRecords(
        { endReason: null, completedAt: null, solutionViewedAt: null },
        [
          { fromStatus: null, toStatus: 'CREATING', actor: 'LEARNER', at: t(0) },
          { fromStatus: 'INITIALIZING', toStatus: 'TERMINATING', actor: 'SYSTEM', at: t(4) },
          { fromStatus: 'TERMINATING', toStatus: 'FAILED', actor: 'SYSTEM', at: t(4, 10) },
        ],
        [],
        [],
        [],
      ).map((r) => r.title),
    ).toEqual(['실습 시작', '실습 환경을 만들지 못함'])

    // 준비 중에 직접 종료
    expect(
      sessionRecords(
        { endReason: 'USER', completedAt: null, solutionViewedAt: null },
        [
          { fromStatus: null, toStatus: 'CREATING', actor: 'LEARNER', at: t(0) },
          { fromStatus: 'INITIALIZING', toStatus: 'TERMINATING', actor: 'LEARNER', at: t(1) },
        ],
        [],
        [],
        [],
      ).map((r) => r.title),
    ).toEqual(['실습 시작', '준비 중에 실습 종료'])

    // 상태 기록이 생기기 전(V13) 세션은 시작 시각으로 시작만
    expect(
      sessionRecords(
        { endReason: 'IDLE', completedAt: null, solutionViewedAt: null, createdAt: t(0) },
        [],
        [],
        hints,
        [],
      ).map((r) => r.title),
    ).toEqual(['실습 시작', '공격 힌트 1 · 방향 열람'])
  })

  it('기록을 학습 단계로 나눔: 상태 변경은 앞 줄을 따르고, 건너뛴 공격은 빈 단계', () => {
    const r = (title: string, stage?: 'ATTACK' | 'DEFENSE') => ({
      key: title,
      at: '',
      title,
      stage,
    })
    const shape = (skipped: boolean, ...records: ReturnType<typeof r>[]) =>
      recordSections(records, skipped).map((s) => [
        s.stage ?? '-',
        s.skipped ? 'skipped' : s.records.map((x) => x.title).join(','),
      ])
    expect(
      shape(false, r('시작'), r('준비'), r('공격', 'ATTACK'), r('방어', 'DEFENSE'), r('종료')),
    ).toEqual([
      ['-', '시작,준비'],
      ['ATTACK', '공격'],
      ['DEFENSE', '방어,종료'],
    ])
    expect(shape(true, r('시작'), r('방어 힌트', 'DEFENSE'))).toEqual([
      ['-', '시작'],
      ['ATTACK', 'skipped'],
      ['DEFENSE', '방어 힌트'],
    ])
  })
})

describe('방어 검증 요청 전 안내(ADR 035)', () => {
  const v = (type: 'ATTACK' | 'DEFENSE', status: 'PASS' | 'FAIL' | 'ERROR' | 'RUNNING') =>
    ({ type, status }) as const

  it('실패 수는 방어 검증 FAIL만', () => {
    expect(
      defenseFails([
        v('ATTACK', 'FAIL'),
        v('DEFENSE', 'FAIL'),
        v('DEFENSE', 'ERROR'),
        v('DEFENSE', 'PASS'),
        v('DEFENSE', 'FAIL'),
      ]),
    ).toBe(2)
    expect(defenseFails(undefined)).toBe(0)
  })

  const lab = {
    defenseAttempts: 1,
    maxDefenseAttempts: 5,
    solutionAvailable: false,
    solutionViewedAt: null,
    completedAt: null,
  }

  it('몇 번째인지와 해답까지 남은 실패', () => {
    expect(defenseRequestNotice(lab, 1)).toBe(
      '2번째 방어 검증이에요. 앞으로 4번 더 실패하면 해답을 볼 수 있어요.',
    )
  })

  it('해답을 볼 수 있게 됐거나 이미 봤으면 그 안내', () => {
    expect(defenseRequestNotice({ ...lab, defenseAttempts: 5, solutionAvailable: true }, 5)).toBe(
      '6번째 방어 검증이에요. 해답을 볼 수 있어요. 해답은 [기록]에서 열어요.',
    )
    expect(
      defenseRequestNotice(
        {
          ...lab,
          defenseAttempts: 5,
          solutionAvailable: true,
          solutionViewedAt: '2026-11-30T00:00:00Z',
        },
        5,
      ),
    ).toBe("6번째 방어 검증이에요. 해답을 본 뒤라 통과하면 '해답 확인 후 PASS'로 남아요.")
  })

  it('완료한 실습은 결과가 바뀌지 않는다는 안내', () => {
    expect(
      defenseRequestNotice(
        {
          ...lab,
          solutionAvailable: true,
          solutionViewedAt: '2026-11-30T00:10:00Z',
          completedAt: '2026-11-30T00:00:00Z',
        },
        0,
      ),
    ).toBe('2번째 방어 검증이에요. 이미 완료한 실습이라 결과는 바뀌지 않아요.')
  })
})

describe('실습 완료 화면(ADR 035)', () => {
  it('을/를은 마지막 글자의 받침으로', () => {
    expect(objectParticle('SQL Injection 로그인 우회')).toBe('를')
    expect(objectParticle('남의 비공개 메모 열람')).toBe('을')
    expect(objectParticle('네트워크 진단으로 명령 실행')).toBe('을')
    expect(objectParticle('주문 내역 IDOR')).toBe('을(를)')
  })

  const at = (min: number) => new Date(Date.UTC(2026, 10, 30, 5, min)).toISOString()
  const v = (
    id: number,
    type: 'ATTACK' | 'DEFENSE',
    status: 'PASS' | 'FAIL' | 'ERROR',
    min: number,
    afterSolution = false,
  ) => ({
    id,
    type,
    status,
    startedAt: at(min),
    finishedAt: at(min),
    message:
      status === 'PASS' && type === 'DEFENSE' ? '공격이 모두 막히고 정상 기능이 동작해요' : 'x',
    afterSolution,
  })
  const lab = {
    createdAt: at(2),
    completedAt: at(41),
    attackSkipped: false,
    attackHintsRevealed: 2,
    defenseHintsRevealed: 1,
  }

  it('시간, 공격 검증, 몇 번 만에 통과, 힌트, 재배포', () => {
    // 최근 순
    const verifications = [
      v(5, 'DEFENSE', 'PASS', 40),
      v(4, 'DEFENSE', 'ERROR', 30),
      v(3, 'DEFENSE', 'FAIL', 20),
      v(2, 'ATTACK', 'PASS', 9),
      v(1, 'ATTACK', 'FAIL', 6),
    ]
    const redeploys = [
      { kind: 'REDEPLOY' as const },
      { kind: 'RESET' as const },
      { kind: 'REDEPLOY' as const },
    ]
    const summary = completeSummary(lab, verifications, redeploys)
    expect(summary.minutes).toBe(39)
    expect(summary.attackPassedAt).toBe(at(9))
    expect(summary.defenseTries).toBe(2)
    expect(summary.redeploys).toBe(2)
    expect(summary.message).toBe('공격이 모두 막히고 정상 기능이 동작해요')
    expect(summary.afterSolution).toBe(false)
  })

  it('공격 검증 기록이 없으면 시각 없음, 해답 확인 후 통과', () => {
    const summary = completeSummary(lab, [v(2, 'DEFENSE', 'PASS', 40, true)], [])
    expect(summary.attackPassedAt).toBeNull()
    expect(summary.defenseTries).toBe(1)
    expect(summary.afterSolution).toBe(true)
  })
})

describe('공격 대상 주소창(ADR 035)', () => {
  it('입력한 경로는 / 로 시작하게, 주소를 붙여 넣으면 경로만', () => {
    expect(targetPath('memos/1')).toBe('/memos/1')
    expect(targetPath('  /memos/1?x=1 ')).toBe('/memos/1?x=1')
    expect(targetPath('')).toBe('/')
    expect(targetPath('http://localhost:8081/memos/2?y=2#top')).toBe('/memos/2?y=2#top')
  })

  it('새로 간 경로는 앞쪽 기록을 지우고 쌓고, 같은 경로는 쌓지 않음', () => {
    let h = targetHistoryStart('/')
    h = targetHistoryVisit(h, '/memos')
    h = targetHistoryVisit(h, '/memos/1')
    h = targetHistoryVisit(h, '/memos/1')
    expect(h).toEqual({ paths: ['/', '/memos', '/memos/1'], index: 2 })
    h = targetHistoryMove(h, -1)
    expect(h).toEqual({ paths: ['/', '/memos', '/memos/1'], index: 1 })
    // 뒤로 간 경로를 다시 읽은 것은 기록을 바꾸지 않음
    expect(targetHistoryVisit(h, '/memos')).toBe(h)
    h = targetHistoryVisit(h, '/memos/5')
    expect(h).toEqual({ paths: ['/', '/memos', '/memos/5'], index: 2 })
    expect(targetHistoryMove(h, 1)).toBe(h)
  })
})
