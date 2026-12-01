import type { MembershipCurrency, MembershipOffer } from '../../../convex/memberships/rules'

export interface OfferFields {
  name: string
  benefits: string
  price: string
  currency: MembershipCurrency
  enabled: boolean
}

export function offerFields(offer: (MembershipOffer & { enabled: boolean }) | null): OfferFields {
  return offer === null
    ? { name: '', benefits: '', price: '', currency: 'usd', enabled: false }
    : { name: offer.name, benefits: offer.benefits.join('\n'), price: (offer.amount / 100).toFixed(2), currency: offer.currency, enabled: offer.enabled }
}

export function offerFromFields(fields: OfferFields): MembershipOffer & { enabled: boolean } {
  const price = fields.price.trim()
  const [whole, decimal = ''] = /^\d{1,5}(?:[.,]\d{1,2})?$/.test(price) ? price.split(/[.,]/) : []
  const amount = whole === undefined ? 0 : Number(whole) * 100 + Number(decimal.padEnd(2, '0'))
  return {
    name: fields.name.trim(),
    benefits: fields.benefits.split(/\r?\n/).map((benefit) => benefit.trim()).filter(Boolean),
    currency: fields.currency,
    enabled: fields.enabled,
    amount,
  }
}
