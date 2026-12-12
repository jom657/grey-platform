import { ADS_REPORTS, adsReportQuery, flattenAdsRow } from '../ads-report'

const range = { startDate: '2026-11-01', endDate: '2026-11-30' }

describe('adsReportQuery', () => {
  it('every report is a read-only GAQL SELECT scoped to the date range', () => {
    for (const r of ADS_REPORTS) {
      const q = adsReportQuery(r, range, 100)
      expect(q).toMatch(/^SELECT /)
      expect(q).not.toMatch(/\b(mutate|INSERT|UPDATE|DELETE)\b/i)
      if (r === 'change_history') {
        expect(q).toContain("change_event.change_date_time >= '2026-11-01 00:00:00'")
        expect(q).toContain("change_event.change_date_time <= '2026-11-30 23:59:59'")
      } else {
        expect(q).toContain("segments.date BETWEEN '2026-11-01' AND '2026-11-30'")
      }
    }
  })

  it('campaigns, search terms and keywords are ordered by spend and limited', () => {
    expect(adsReportQuery('campaigns', range, 50)).toMatch(/FROM campaign\b[\s\S]*ORDER BY metrics\.cost_micros DESC\s+LIMIT 50$/)
    expect(adsReportQuery('search_terms', range, 250)).toMatch(/FROM search_term_view[\s\S]*LIMIT 250$/)
    expect(adsReportQuery('keywords', range, 10)).toMatch(/FROM keyword_view[\s\S]*LIMIT 10$/)
  })

  it('account_daily is one row per day from the customer, no limit', () => {
    const q = adsReportQuery('account_daily', range, 100)
    expect(q).toMatch(/FROM customer\b/)
    expect(q).toContain('segments.date,')
    expect(q).not.toMatch(/LIMIT/)
  })

  it('a single-day range uses BETWEEN too', () => {
    expect(adsReportQuery('campaigns', { startDate: '2026-11-05', endDate: '2026-11-05' }, 5)).toContain("BETWEEN '2026-11-05' AND '2026-11-05'")
  })

  it('refuses a date that is not YYYY-MM-DD (nothing reaches the query)', () => {
    expect(() => adsReportQuery('campaigns', { startDate: "2026-11-01' OR 1=1 --", endDate: '2026-11-30' }, 5)).toThrow()
  })
})

describe('flattenAdsRow', () => {
  it('flattens nested fields to dotted snake_case keys and turns micros into money', () => {
    const row = flattenAdsRow({
      campaign: { id: '123', name: 'Search - Plumbing', advertisingChannelType: 'SEARCH' },
      campaignBudget: { amountMicros: '50000000' },
      metrics: { costMicros: '1234560000', clicks: '40', ctr: 0.05, averageCpc: 30864000, conversions: 3.5, costPerConversion: 352731428.57 },
      segments: { date: '2026-11-03' },
    })
    expect(row).toEqual({
      'campaign.id': '123',
      'campaign.name': 'Search - Plumbing',
      'campaign.advertising_channel_type': 'SEARCH',
      'campaign_budget.amount': 50,
      'metrics.cost': 1234.56,
      'metrics.clicks': 40,
      'metrics.ctr': 0.05,
      'metrics.average_cpc': 30.86,
      'metrics.conversions': 3.5,
      'metrics.cost_per_conversion': 352.73,
      'segments.date': '2026-11-03',
    })
  })

  it('joins ad text arrays and plain arrays', () => {
    const row = flattenAdsRow({
      adGroupAd: { ad: { responsiveSearchAd: { headlines: [{ text: 'Plumber Near You' }, { text: '24/7 Service', pinnedField: 'HEADLINE_1' }] }, finalUrls: ['https://a.test/'] } },
      changeEvent: { changedFields: 'name,status' },
    })
    expect(row['ad_group_ad.ad.responsive_search_ad.headlines']).toBe('Plumber Near You | 24/7 Service')
    expect(row['ad_group_ad.ad.final_urls']).toBe('https://a.test/')
    expect(row['change_event.changed_fields']).toBe('name,status')
  })
})
