# Licence Check

Checks that an agency's music licence covers its campaign before publishing, and fixes any gap in one payment. The full brief and build rules are in `CLAUDE.md`.

## Run locally

```sh
npm install
cp .env.example .env.local   # fill in test keys by hand; never commit this file
npm run seed                 # sample composers + test-tone tracks
npm run dev                  # http://localhost:4242
npm test
```

Stripe sandbox and test keys only.
