# Licence Check

Checks that an agency's music licence covers its campaign before publishing, and fixes any gap in one payment. The full brief and build rules are in `CLAUDE.md`.

## Run locally

```sh
npm install
cp .env.example .env.local   # fill in test keys by hand; never commit this file
npm run seed                 # sample composers + test-tone tracks
npm run dev                  # http://localhost:4242
```

In a second terminal, forward Stripe sandbox webhooks:

```sh
stripe listen --forward-to localhost:4242/webhook \
  --events checkout.session.completed,checkout.session.expired,invoice.paid,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted
```

Test card: `4242 4242 4242 4242`, any future date, any CVC. The sandbox is an India account, so a 3D Secure screen appears: choose Complete.

```sh
npm test
```

Stripe sandbox and test keys only.
