# Creator subscriptions in Stripe test mode

Use a Stripe sandbox with the Super Crush development Convex deployment. Create a secret test key and configure the sandbox’s Customer Portal to allow cancellation at the end of the billing period and payment method changes. Keep plan changes off in the portal so fans stay on the creator’s offer they selected.

Set these environment variables on the target Convex deployment. Enter secrets through the Dashboard or use `bunx convex env set NAME` to enter them without putting them in shell history.

| Variable | Value |
| --- | --- |
| `STRIPE_SECRET_KEY` | A sandbox secret key with the `sk_test_` prefix |
| `STRIPE_WEBHOOK_SECRET` | The signing secret for this sandbox endpoint |
| `STRIPE_BILLING_ORIGIN` | The exact frontend origin for checkout returns, such as `http://localhost:3000`, with no trailing slash |

In Stripe Workbench, create a sandbox event destination for `https://<development-deployment>.convex.site/webhooks/stripe`. Subscribe to `checkout.session.completed`, `checkout.session.expired`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, and `invoice.payment_failed`. Use the event destination’s secret for `STRIPE_WEBHOOK_SECRET`.

1. Sign in as a creator, open **Creator dashboard → Subscriptions**, and save a monthly plan with **Show this plan on my profile** selected.
2. Sign in as a different fan, open the creator’s profile, and complete **Subscribe in test mode** with Stripe’s sandbox card details.
3. Open **Settings → Subscriptions**. Verify that the status becomes active after the signed webhook arrives. Open **Manage test billing**, schedule cancellation, and verify that the app shows the end date.
4. Edit the creator’s price. Start a checkout as a new fan and confirm the new price. Check that the original fan’s billing retains the amount they selected.

[Stripe sandbox testing](https://docs.stripe.com/testing) and [Customer Portal configuration](https://docs.stripe.com/customer-management/configure-portal).
