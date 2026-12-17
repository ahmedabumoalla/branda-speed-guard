# Branda speed guard (حارس السرعة)

Watches the public pages of https://barndaksa.com from outside the platform. It holds no platform code: the platform's own repository is private, and this one is public so that GitHub Actions runs it at no cost.

| Part | When | What it does |
|---|---|---|
| Watch (`speed-guard-watch.yml`) | Every ten minutes, all day | Times plain GET requests to the public pages and to the catalogue, which reads the database. A page type that is slow (over 3 s) or failing three rounds in a row gives one WhatsApp alert, repeated every 30 minutes while it lasts, and one message when it recovers |
| After deployment (`speed-guard-deploy.yml`) | When the watch sees a new production deployment on the live site | Lighthouse on a throttled mobile profile, median of three runs, on the main public pages. Over a budget: a WhatsApp alert and a failed run. It never rolls back |

The third part of the guard, the page weight check that stops a production build, runs inside the platform's build and stays in the platform's repository.

## How it runs

- One watch run repeats its round every ten minutes for 340 minutes and then starts the next run itself. The hourly schedule only restarts a broken chain. Start it by hand once with `gh workflow run speed-guard-watch.yml`
- The watch reads the deployment id from the asset links of a public page. No access to the platform's repository or to its host is needed
- Requests are GET only, with the user agent `BrandaSpeedGuard`, which the platform leaves out of its statistics
- Limits and page lists are in `speed-guard.config.json`. Budgets come from measurements
- WhatsApp alerts read four repository secrets: `SPEED_GUARD_WA_API_URL`, `SPEED_GUARD_WA_INSTANCE`, `SPEED_GUARD_WA_TOKEN`, `SPEED_GUARD_WA_TO`. Never write a phone number or a key in this repository: it is public. Without the secrets the alert is the failed run's email

Do not remove or disable it. Do not move it into the platform's private repository: there it would use paid minutes.
