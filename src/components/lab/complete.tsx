import { useQuery } from '@tanstack/react-query'
import { ShieldCheckIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'

import {
  getChallengeOptions,
  listChallengesOptions,
} from '@/api/generated/@tanstack/react-query.gen'
import type {
  ChallengeResponse,
  LabSessionResponse,
  RedeployResponse,
  VerificationResponse,
} from '@/api/generated/types.gen'
import { Panel } from '@/components/lab/attack'
import { Button, buttonVariants } from '@/components/ui/button'
import { clockTime, completeSummary, objectParticle } from '@/lib/lab'
import { DIFFICULTY_LABEL } from '@/lib/problems'
import { cn } from '@/lib/utils'

/**
 * 실습 완료 화면(ADR 035, 시안 `lab/09-complete`). 첫 방어 검증 PASS 때 작업 영역이 이 화면으로 바뀐다.
 * 공격·기능 개수는 API에 없어서(ADR 025) 검증 메시지를 그대로 쓴다
 */
export function CompletePanel({
  lab,
  verifications,
  redeploys,
  onOpenRecords,
  onStartNext,
  onEnd,
}: {
  lab: LabSessionResponse
  verifications?: VerificationResponse[]
  redeploys?: RedeployResponse[]
  /** [해답 보기]: 해답은 기록 화면 맨 아래에 있다 */
  onOpenRecords: () => void
  /** [이 실습 정리하고 시작]: 이 실습을 끝내고 그 문제 상세로 */
  onStartNext: (challengeId: number) => void
  onEnd: () => void
}) {
  const summary = completeSummary(lab, verifications ?? [], redeploys ?? [])
  const next = useNextProblems(lab.challengeId)
  return (
    <Panel className="px-8 py-10">
      <div className="mx-auto max-w-200">
        <div className="flex items-center gap-7">
          <div
            aria-hidden
            className="grid size-30 shrink-0 place-items-center rounded-full border-2 border-foreground/80 text-center"
          >
            <div>
              <ShieldCheckIcon className="mx-auto size-6" />
              <p className="mt-3 text-[11px] font-bold tracking-[0.14em]">HACKFORGE</p>
              <p className="text-[11px] font-semibold">방어 완료</p>
            </div>
          </div>
          <div className="min-w-0">
            <p className="font-mono text-xs text-muted-foreground tabular-nums">
              No.{lab.challengeId} · {clockTime(lab.createdAt)} –{' '}
              {lab.completedAt && clockTime(lab.completedAt)} · {summary.minutes}분
            </p>
            <h1 className="mt-1.5 text-[28px] leading-tight font-semibold tracking-tight">
              {lab.challengeTitle}
              {objectParticle(lab.challengeTitle)} 막았어요
            </h1>
            <p className="mt-1.5 text-muted-foreground">
              {summary.message}
              {summary.afterSolution && ' 해답을 본 뒤 통과했어요.'}
            </p>
          </div>
        </div>

        <dl className="mt-8 grid grid-cols-4 divide-x rounded-xl border">
          <Stat label="공격 검증">
            {lab.attackSkipped
              ? '건너뜀'
              : summary.attackPassedAt
                ? `${clockTime(summary.attackPassedAt)} PASS`
                : 'PASS'}
          </Stat>
          <Stat label="방어 검증">{summary.defenseTries}회 만에 PASS</Stat>
          <Stat label="힌트">
            공격 {lab.attackHintsRevealed} · 방어 {lab.defenseHintsRevealed}
          </Stat>
          <Stat label="재배포">{summary.redeploys}회</Stat>
        </dl>

        {next.length > 0 && (
          <section className="mt-8">
            <h2 className="text-[13px] font-semibold text-muted-foreground">다음 문제</h2>
            <ul className="mt-2.5 grid grid-cols-2 gap-3">
              {next.map(({ reason, challenge }) => (
                <li key={challenge.id} className="rounded-xl border px-4 py-3.5">
                  <p className="text-xs text-muted-foreground">
                    {reason} · {challenge.category.name} · {DIFFICULTY_LABEL[challenge.difficulty]}
                  </p>
                  <p className="mt-1 font-semibold">{challenge.title}</p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-3"
                    onClick={() => onStartNext(challenge.id)}
                  >
                    이 실습 정리하고 시작
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="mt-8 flex items-center gap-2">
          <Link to="/problems" className={buttonVariants({ size: 'sm' })}>
            문제 목록으로
          </Link>
          {(lab.solutionAvailable || lab.solutionViewedAt) && (
            <Button variant="outline" size="sm" onClick={onOpenRecords}>
              해답 보기
            </Button>
          )}
          <Link to="/records" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            내 기록
          </Link>
          <Button variant="ghost" size="sm" className="ml-auto" onClick={onEnd}>
            실습 환경 정리(종료)
          </Button>
        </div>
      </div>
    </Panel>
  )
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="px-4 py-3.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn('mt-1 font-semibold tabular-nums')}>{children}</dd>
    </div>
  )
}

/**
 * 다음 문제: 같은 분류에서 아직 끝내지 않은 공개 문제 하나(쉬운 순)와, 끝내지 못한 다른 문제 하나(ADR 035).
 * 지금 문제와 예정 문제는 뺀다(ADR 031)
 */
function useNextProblems(challengeId: number): { reason: string; challenge: ChallengeResponse }[] {
  const current = useQuery(getChallengeOptions({ path: { id: challengeId } })).data
  const sameCategory = useQuery({
    ...listChallengesOptions({
      query: {
        category: current ? [current.category.key] : [],
        myStatus: ['NOT_STARTED', 'UNFINISHED'],
        sort: 'DIFFICULTY',
      },
    }),
    enabled: !!current,
  }).data
  const unfinished = useQuery(listChallengesOptions({ query: { myStatus: ['UNFINISHED'] } })).data
  const open = (c: ChallengeResponse) => c.id !== challengeId && c.status === 'PUBLISHED'
  const same = sameCategory?.items.find(open)
  const other = unfinished?.items.find((c) => open(c) && c.id !== same?.id)
  return [
    ...(same ? [{ reason: '같은 분류', challenge: same }] : []),
    ...(other ? [{ reason: '끝내지 못한 문제', challenge: other }] : []),
  ]
}
