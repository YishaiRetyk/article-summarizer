# PostHog project settings: checklist

Spec 10.4 and 10.5. The browser init turns these features off, and so do the project's settings, so a setting
changed in PostHog cannot turn one back on. The values are in `project-settings.json`. The insights and the
dashboard are in `insights/` and `dashboard.json`.

## Applied through the PostHog MCP

`project-settings-update` was called once, with the body of `project-settings.json`, on 2026-12-12.
`project-get` read the values back.

| Setting (PostHog UI)                 | API field                              | Value                                             |
| ------------------------------------ | -------------------------------------- | ------------------------------------------------- |
| Autocapture                          | `autocapture_opt_out`                  | `true` (off)                                      |
| Exception autocapture                | `autocapture_exceptions_opt_in`        | `false`                                           |
| Web vitals                           | `autocapture_web_vitals_opt_in`        | `false`                                           |
| Console logs (replay)                | `capture_console_log_opt_in`           | `false`                                           |
| Network performance                  | `capture_performance_opt_in`           | `false`                                           |
| Session recording                    | `session_recording_opt_in`             | `false`                                           |
| Heatmaps                             | `heatmaps_opt_in`                      | `false`                                           |
| Dead clicks                          | `capture_dead_clicks`                  | `false`                                           |
| Surveys                              | `surveys_opt_in`                       | `false`                                           |
| Discard client IP data               | `anonymize_ips`                        | `true` (on)                                       |
| Internal and test account filter     | `test_account_filters`                 | `environment` = `production`, `is_proof` ≠ `true` |
| Filter test accounts in new insights | `test_account_filters_default_checked` | `true`                                            |

Before this change the internal-and-test filter held one cohort filter (cohort 377211, `not_in`). The insights
filter by the two properties themselves, so they do not depend on this setting: the failures chart by
`environment` = `production` and `is_proof` ≠ `true`, the funnel by `environment` = `production` and
`is_proof` = `false`. The funnel's filter was changed to that on 2026-12-13 (issue #27): with `is_proof` ≠
`true` and its breakdown by `cached` at the last step, the saved funnel matched nothing.

Then `dashboard-create` made the dashboard "Article summaries", `insight-create` made the two insights from the
JSON files on that dashboard, and `dashboard-update` set the layout of `dashboard.json`.

## For a human to do

1. **The usage alert** (spec 10.4). The MCP can read billing but cannot set an alert. In PostHog, open
   Organization settings, then Billing. For Product analytics, set a billing limit or usage alert below the free
   allowance.
   **Not set, 2026-12-13:** the organization is on the free tier with no payment method, so it cannot be billed;
   a billing limit or usage alert applies only once a card is on file.
2. **Check the values above.** Open Project settings and confirm that each switch in the table shows the value
   given there. If someone changes a switch in the UI, the init in `lib/analytics/browser.ts` still keeps the
   feature off in the browser.

## To reproduce on a new project

Send `project-settings.json` to `PATCH /api/projects/<id>/` with a personal API key. Create each file in
`insights/` with `POST /api/projects/<id>/insights/`, adding `"dashboards": [<dashboard id>]` to its body. Or
make the same calls through the PostHog MCP, as above.
