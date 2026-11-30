import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'

import { TargetPanel } from './target-panel'
import { saveScenario } from '@/mocks/scenario'
import { setupMockServer } from '@/test/app'

const server = setupMockServer()

function renderPanel() {
  saveScenario({ account: 'learner', lab: 'READY' })
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <TargetPanel labId={42} url="http://localhost:8081/" />
    </QueryClientProvider>,
  )
  return {
    frame: () => screen.getByTitle('공격 대상') as HTMLIFrameElement,
    address: () => screen.getByRole('textbox', { name: '공격 대상 경로' }),
  }
}

describe('공격 대상 주소창(ADR 035)', () => {
  it('호스트는 고정하고 경로를 고쳐 Enter로 이동, 뒤로·앞으로', async () => {
    const { frame, address } = renderPanel()
    expect(screen.getByText('http://localhost:8081')).toBeInTheDocument()
    expect(address()).toHaveValue('/')
    expect(screen.getByRole('button', { name: '뒤로' })).toBeDisabled()

    await userEvent.click(address())
    await userEvent.keyboard('memos/1?x=1{Enter}')
    expect(frame().src).toBe('http://localhost:8081/memos/1?x=1')
    expect(address()).toHaveValue('/memos/1?x=1')

    await userEvent.click(screen.getByRole('button', { name: '뒤로' }))
    expect(frame().src).toBe('http://localhost:8081/')
    expect(address()).toHaveValue('/')
    await userEvent.click(screen.getByRole('button', { name: '앞으로' }))
    expect(frame().src).toBe('http://localhost:8081/memos/1?x=1')
    expect(screen.getByRole('button', { name: '앞으로' })).toBeDisabled()
    expect(screen.getByRole('link', { name: '새 탭으로 열기' })).toHaveAttribute(
      'href',
      'http://localhost:8081/memos/1?x=1',
    )
  })

  it('화면 안에서 이동하면 다 불러온 뒤 서버가 기록한 경로로 주소창이 바뀜', async () => {
    server.use(
      http.get('*/api/labs/:id/target-location', () =>
        HttpResponse.json({ path: '/memos/2', at: '2026-11-30T00:00:00Z' }),
      ),
    )
    const { frame, address } = renderPanel()
    fireEvent.load(frame())
    await waitFor(() => expect(address()).toHaveValue('/memos/2'))
    // 화면 안에서 간 곳도 뒤로 갈 수 있다
    expect(screen.getByRole('button', { name: '뒤로' })).toBeEnabled()
  })

  it('이동 기록이 없으면(204) 주소창은 그대로', async () => {
    const { frame, address } = renderPanel()
    fireEvent.load(frame())
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(address()).toHaveValue('/')
  })

  it('입력하다 Esc면 현재 경로로 돌아감', async () => {
    const { frame, address } = renderPanel()
    await userEvent.click(address())
    await userEvent.keyboard('/admin{Escape}')
    expect(address()).toHaveValue('/')
    expect(frame().src).toBe('http://localhost:8081/')
  })
})
