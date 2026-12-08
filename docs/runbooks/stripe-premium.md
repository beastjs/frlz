# Stripe Premium setup

Create a Super Crush Premium product in Stripe with a positive, fixed monthly recurring price in the target mode. Configure the [Stripe Customer Portal](https://docs.stripe.com/customer-management/configure-portal) to let members update their payment method and cancel, and keep plan switching disabled.

Set these variables on the target Convex deployment through the Convex Dashboard.

| Variable | Value |
| --- | --- |
| `STRIPE_PREMIUM_SECRET_KEY` | Stripe secret key for the target mode. Use a test key on development and a live key for production billing. |
| `STRIPE_PREMIUM_PRICE_ID` | The monthly Stripe price ID (beginning with `price_`) in the same Stripe account and mode. |
| `STRIPE_PREMIUM_WEBHOOK_SECRET` | The signing secret for the Premium event destination in that Stripe mode. |
| `STRIPE_BILLING_ORIGIN` | The exact frontend origin, without a trailing slash. Live checkout requires HTTPS. |

In Stripe Workbench, create a [snapshot event destination](https://docs.stripe.com/webhooks) at `https://<deployment>.convex.site/webhooks/stripe/premium`. Choose API version `2025-03-31.basil` or later and subscribe to `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, and `invoice.paid`.

On a development deployment, sign in, open **Premium**, and complete a Stripe test checkout. On return, confirm the page shows active access after Stripe sends the subscription and invoice events. Open **Manage subscription** and schedule cancellation at the end of the billing period. Confirm Premium shows the access end date. A second account should still see the subscription offer.

Keep the Stripe account and mode stable on each deployment after accepting payments. To change the price for future signups, set a new price ID in the same Stripe account and mode while leaving existing subscriptions on their current price.
