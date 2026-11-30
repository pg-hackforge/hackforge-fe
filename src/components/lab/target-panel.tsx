import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeftIcon, ArrowRightIcon, ExternalLinkIcon, RotateCwIcon } from 'lucide-react'
import { useState, type KeyboardEvent, type ReactNode } from 'react'

import { getTargetLocationOptions } from '@/api/generated/@tanstack/react-query.gen'
import {
  targetHistoryMove,
  targetHistoryStart,
  targetHistoryVisit,
  targetPath,
  type TargetHistory,
} from '@/lib/lab'
import { cn } from '@/lib/utils'

/**
 * 공격 대상 화면(ADR 022, ADR 035, 확정 캡처 `lab-target`). 공격 대상 포트의 주소를 iframe으로 연다. 문제 서비스의 화면이라 우리 테마를 따르지 않는다.
 * 다른 origin이라 iframe 안의 주소를 직접 읽을 수 없어서, iframe을 다 불러올 때마다 gateway가 기록한 마지막 경로를 물어 주소창에 둔다.
 * 주소창은 호스트를 고정하고 경로만 고친다. 뒤로·앞으로는 이 화면이 지나간 경로로 다시 연다(POST로 연 페이지를 다시 보내지는 않음)
 */
export function TargetPanel({ labId, url }: { labId: number; url: string }) {
  const queryClient = useQueryClient()
  // mock 모드의 공격 대상은 data URL이라 이동할 수 없다
  const mock = url.startsWith('data:')
  const start = mock ? null : new URL(url)
  const origin = start?.origin ?? 'http://localhost:8081'
  const [history, setHistory] = useState<TargetHistory>(() =>
    targetHistoryStart(start ? start.pathname + start.search : '/'),
  )
  // iframe이 지금 여는 경로. key가 바뀌면 다시 연다
  const [frame, setFrame] = useState({ path: history.paths[0], key: 0 })
  // 입력 중인 값. 입력하지 않을 때는 현재 경로를 보여 준다
  const [draft, setDraft] = useState<string | null>(null)
  const current = history.paths[history.index]

  const open = (path: string) => setFrame((f) => ({ path, key: f.key + 1 }))
  const go = (path: string) => {
    setHistory((h) => targetHistoryVisit(h, path))
    open(path)
  }
  const move = (step: -1 | 1) => {
    const next = targetHistoryMove(history, step)
    if (next === history) return
    setHistory(next)
    open(next.paths[next.index])
  }
  const onLoad = async () => {
    if (mock) return
    try {
      const location = await queryClient.fetchQuery({
        ...getTargetLocationOptions({ path: { id: labId } }),
        staleTime: 0,
      })
      // 기록이 없으면(204) 내용이 비어 온다
      if (location && 'path' in location) setHistory((h) => targetHistoryVisit(h, location.path))
    } catch {
      // 주소창만 못 바꾼다. 공격 대상 화면은 그대로 쓴다
    }
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && draft !== null) {
      event.preventDefault()
      go(targetPath(draft))
      setDraft(null)
      event.currentTarget.blur()
    }
    if (event.key === 'Escape') {
      setDraft(null)
      event.currentTarget.blur()
    }
  }

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center gap-1 border-b px-3 py-2">
        <NavButton label="뒤로" disabled={mock || history.index === 0} onClick={() => move(-1)}>
          <ArrowLeftIcon className="size-4" aria-hidden />
        </NavButton>
        <NavButton
          label="앞으로"
          disabled={mock || history.index === history.paths.length - 1}
          onClick={() => move(1)}
        >
          <ArrowRightIcon className="size-4" aria-hidden />
        </NavButton>
        <NavButton label="다시 불러오기" onClick={() => open(current)}>
          <RotateCwIcon className="size-4" aria-hidden />
        </NavButton>
        <label className="ml-1 flex min-w-0 flex-1 items-center rounded-md border bg-background px-3 py-1 font-mono text-[12.5px] focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/50">
          <span className="shrink-0 text-muted-foreground">
            {origin}
            {mock && ' (mock)'}
          </span>
          <input
            aria-label="공격 대상 경로"
            spellCheck={false}
            autoComplete="off"
            readOnly={mock}
            value={draft ?? current}
            onFocus={(event) => {
              setDraft(current)
              event.currentTarget.select()
            }}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => setDraft(null)}
            onKeyDown={onKeyDown}
            className="min-w-0 flex-1 bg-transparent outline-none"
          />
        </label>
        <a
          href={mock ? url : origin + current}
          target="_blank"
          rel="noreferrer"
          aria-label="새 탭으로 열기"
          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ExternalLinkIcon className="size-4" aria-hidden />
        </a>
      </div>
      <iframe
        key={frame.key}
        src={mock ? url : origin + frame.path}
        title="공격 대상"
        onLoad={() => void onLoad()}
        className="min-h-0 flex-1 bg-white"
      />
    </div>
  )
}

function NavButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground',
        'disabled:pointer-events-none disabled:opacity-40',
      )}
    >
      {children}
    </button>
  )
}
