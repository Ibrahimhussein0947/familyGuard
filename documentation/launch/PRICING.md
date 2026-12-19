# Pricing

## What is already in the database (`backend/prisma/seed.ts`)
| Plan | Price | Children | Notes |
|---|---|---|---|
| Free | 0 | 1 | Basic reports, 7 days of history |
| Family | 4.99 per month | 5 | Detailed reports, advanced scheduling, 90 days |
| Premium | 8.99 per month | 8 | Extended reports, AI features, 365 days |
| Business / School | by arrangement | 100 | Group management, admin console |

Currency and billing period are not recorded in the seed: decide them (and the price per country) before launch. **Payments are not implemented**: plans only limit the number of children today.

## Principles
- **Basic safety is never paywalled:** usage monitoring, daily limit, bedtime and blocking apps stay free (the code already enforces this). A parent should never have to pay to keep a child safe.
- Charge for scale and extras: more children, longer history, AI summaries, advanced reports.
- Be honest about what each plan includes. No "free" trial that quietly bills.

## Suggested launch
1. **Private beta: everything free**, in exchange for feedback (see `BETA-PLAN.md`).
2. **Public launch:** Free plan plus Family. Add Premium (AI) once AI summaries have been tried with a real key and read for tone.
3. Local price and payment methods for your first country (for example a card, a wallet, or the store's own billing). Using Google Play Billing for in-app purchases is required for most digital subscriptions on Play.
4. Offer an annual price at a discount, and a clear cancel button.

## To build
Store billing integration, plan upgrade and downgrade screens, receipts and refunds handling, and enforcement of plan features such as history length and the AI setting.
