/**
 * The old Settings → Connections address lands on the kit's Settings → Integrations.
 */
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { describe, expect, it } from 'vitest'
import ConnectionsRedirect from '../../../ui/pages/ConnectionsRedirect'

function Where() {
  const { pathname, search } = useLocation()
  return <p>{`${pathname}${search}`}</p>
}

describe('Settings → Connections', () => {
  it('redirects to the Integrations tab', async () => {
    render(
      <MemoryRouter initialEntries={['/settings/connections']}>
        <Routes>
          <Route path="/settings/connections" element={<ConnectionsRedirect />} />
          <Route path="/settings" element={<Where />} />
        </Routes>
      </MemoryRouter>
    )
    expect(await screen.findByText('/settings?tab=integrations')).toBeTruthy()
  })
})
