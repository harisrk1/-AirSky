import { describe, expect, it } from 'vitest'
import { supportUrl } from './support'

describe('the support link', () => {
  it('is off until an address is set', () => {
    expect(supportUrl('')).toBeNull()
    expect(supportUrl('   ')).toBeNull()
  })

  it('takes a plain https page from any platform', () => {
    expect(supportUrl('https://www.patreon.com/example')).toBe('https://www.patreon.com/example')
    expect(supportUrl('https://github.com/sponsors/example')).toBe('https://github.com/sponsors/example')
  })

  it('refuses anything that is not a plain public https address', () => {
    expect(supportUrl('http://www.patreon.com/example')).toBeNull()
    expect(supportUrl('javascript:alert(1)')).toBeNull()
    expect(supportUrl('https://user:pass@example.org/')).toBeNull()
    expect(supportUrl('https://localhost/')).toBeNull()
    expect(supportUrl('patreon.com/example')).toBeNull()
  })
})
