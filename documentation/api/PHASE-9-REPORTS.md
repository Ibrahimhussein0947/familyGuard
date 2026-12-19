# Daily, weekly and monthly reports

All three reports are built from the same measured usage rows, so totals reconcile.

| Report | Screen | PDF | Automatic notification |
|---|---|---|---|
| Daily | Reports, Day tab | `GET /v1/children/:id/reports/day.pdf?date=YYYY-MM-DD` | Optional, **off by default**. From 20:00 family time: today's total, compared with yesterday |
| Weekly | Reports, Week tab | `.../reports/weekly.pdf?date=` | On by default. Monday from 08:00: last week |
| Monthly | Reports, Month tab | `.../reports/monthly.pdf?month=YYYY-MM` | On by default. The 1st from 08:00: last month |

- `GET /v1/children/:id/reports/day?date=` returns the same shape as the weekly and monthly report (`kind: "DAILY"`), compared with the day before. The Day tab itself still reads `.../reports/daily`, which adds limit violations and device status.
- Settings, per guardian: `PATCH /v1/me` with `dailySummary`, `weeklySummary` or `monthlySummary`.
- Notifications use the `REPORT_READY` type with `data.kind` of `DAILY`, `WEEKLY` or `MONTHLY`.
- Each summary is sent **once** per guardian, child and period. A job that was down catches up later, and a period with no measured usage sends nothing.
- Migration `0012_report_summaries` adds the two settings.

Not built: emailed reports. Reports and summaries appear only in the app (and as a push if the guardian has a push token).
