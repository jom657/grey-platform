import {
  slugifyClientName,
  chooseAgentClientMatch,
  type BridgeAccount,
  type BridgeCandidate,
} from '../bridge'

const acct = (o: Partial<BridgeAccount> = {}): BridgeAccount => ({
  id: 'acc1',
  businessName: 'Acme Plumbing',
  contactEmail: 'joe@acme.com',
  ghlLocationId: 'loc1',
  projectClientIds: [],
  ...o,
})
const cand = (o: Partial<BridgeCandidate> = {}): BridgeCandidate => ({
  id: 'cl1',
  name: 'Acme Plumbing',
  contactEmail: 'joe@acme.com',
  ghlLocationId: 'loc1',
  clientAccountId: null,
  ...o,
})

describe('slugifyClientName', () => {
  it('slugifies', () => expect(slugifyClientName('Acme Plumbing!')).toBe('acme-plumbing'))
  it('falls back on empty', () => expect(slugifyClientName('   ')).toBe('client'))
})

describe('chooseAgentClientMatch', () => {
  it('links via shared project client id first', () => {
    const d = chooseAgentClientMatch(
      acct({ projectClientIds: ['cl9'], ghlLocationId: null, contactEmail: null }),
      [cand({ id: 'cl9', ghlLocationId: null, contactEmail: null, name: 'Different' })],
    )
    expect(d).toEqual({ action: 'link', clientId: 'cl9' })
  })
  it('links via ghlLocationId', () => {
    expect(
      chooseAgentClientMatch(acct({ contactEmail: null }), [
        cand({ id: 'cl2', name: 'x', contactEmail: null }),
      ]),
    ).toEqual({ action: 'link', clientId: 'cl2' })
  })
  it('links via email when no ghl match', () => {
    expect(
      chooseAgentClientMatch(acct({ ghlLocationId: null }), [
        cand({ id: 'cl3', ghlLocationId: null, name: 'x' }),
      ]),
    ).toEqual({ action: 'link', clientId: 'cl3' })
  })
  it('links via normalized name last', () => {
    expect(
      chooseAgentClientMatch(acct({ ghlLocationId: null, contactEmail: null }), [
        cand({ id: 'cl4', ghlLocationId: null, contactEmail: null, name: 'acme plumbing' }),
      ]),
    ).toEqual({ action: 'link', clientId: 'cl4' })
  })
  it('creates when nothing matches', () => {
    expect(
      chooseAgentClientMatch(
        acct({ ghlLocationId: null, contactEmail: null, businessName: 'Nomatch' }),
        [cand()],
      ),
    ).toEqual({ action: 'create' })
  })
  it('flags conflict when the only match is linked to another account', () => {
    const d = chooseAgentClientMatch(acct(), [cand({ clientAccountId: 'other' })])
    expect(d.action).toBe('conflict')
  })
  it('is idempotent: already linked to this account -> link', () => {
    expect(chooseAgentClientMatch(acct(), [cand({ clientAccountId: 'acc1' })])).toEqual({
      action: 'link',
      clientId: 'cl1',
    })
  })
  it('flags ambiguous when two distinct candidates match the winning rule', () => {
    const d = chooseAgentClientMatch(acct(), [cand({ id: 'a' }), cand({ id: 'b' })])
    expect(d.action).toBe('ambiguous')
  })
})
