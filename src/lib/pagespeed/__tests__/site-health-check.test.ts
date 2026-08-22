import { runSiteHealthCheck } from '../api'

describe('runSiteHealthCheck (no-network branches)', () => {
  const OLD = process.env.PAGESPEED_API_KEY

  afterEach(() => {
    process.env.PAGESPEED_API_KEY = OLD
  })

  it('returns no-website for a blank url', async () => {
    const r = await runSiteHealthCheck('   ', 'mobile')
    expect(r).toEqual({ configured: false, reason: 'no-website' })
  })

  it('returns env-missing when PAGESPEED_API_KEY is unset', async () => {
    delete process.env.PAGESPEED_API_KEY
    const r = await runSiteHealthCheck('https://example.com', 'mobile')
    expect(r).toEqual({ configured: false, reason: 'env-missing' })
  })
})
