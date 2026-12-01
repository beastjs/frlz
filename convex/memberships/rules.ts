import { type Infer, v } from "convex/values";

export const vMembershipCurrency = v.union(v.literal("usd"), v.literal("php"), v.literal("eur"), v.literal("gbp"));
export type MembershipCurrency = Infer<typeof vMembershipCurrency>;
export const MEMBERSHIP_CURRENCIES: readonly MembershipCurrency[] = ["usd", "php", "eur", "gbp"];
export const MIN_MONTHLY_AMOUNT = { usd: 100, php: 5000, eur: 100, gbp: 100 } as const;
export const MAX_MONTHLY_AMOUNT = 999_999;
export const MEMBERSHIP_NAME_MAX = 60;
export const MEMBERSHIP_BENEFIT_MAX = 140;
export const MEMBERSHIP_BENEFITS_MAX = 8;
export const CHECKOUT_LIFETIME_SECONDS = 60 * 60;

export const membershipOfferFields = {
  name: v.string(),
  benefits: v.array(v.string()),
  amount: v.number(),
  currency: vMembershipCurrency,
};
export const vMembershipOffer = v.object(membershipOfferFields);
export type MembershipOffer = Infer<typeof vMembershipOffer>;

export function membershipOfferProblem(offer: MembershipOffer): string | null {
  const name = offer.name.trim();
  if (!name || Array.from(name).length > MEMBERSHIP_NAME_MAX) return "Enter a plan name up to 60 characters.";
  if (offer.benefits.length < 1 || offer.benefits.length > MEMBERSHIP_BENEFITS_MAX || offer.benefits.some((benefit) => {
    const length = Array.from(benefit.trim()).length;
    return length < 1 || length > MEMBERSHIP_BENEFIT_MAX;
  })) return "List 1 to 8 benefits, up to 140 characters each.";
  if (!Number.isSafeInteger(offer.amount) || offer.amount < MIN_MONTHLY_AMOUNT[offer.currency] || offer.amount > MAX_MONTHLY_AMOUNT) {
    return "Enter a monthly price within the displayed range.";
  }
  return null;
}

export function money(amount: number, currency: MembershipCurrency): string {
  return new Intl.NumberFormat("en", { style: "currency", currency: currency.toUpperCase(), currencyDisplay: "code" }).format(amount / 100);
}
