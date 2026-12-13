# GA6 Chart Agent

Private Railway worker for the TDS 2026 Sep GA6 question 2 chart task.

The worker polls the signed chart page every 30 seconds, reads date/value pairs from the interactive chart, validates them, writes report.json, README.md, and extract.txt in a single Git commit, then submits the report permalink.

## Required Railway variables

- GA6_CHART_URL: the private, signed Open your chart URL. Never commit it or print it in logs.
- GITHUB_TOKEN: a GitHub token limited to contents write access for this repository.
- GITHUB_REPOSITORY: defaults to 23f2005605/ga6-night-chart-agent.

The worker stops at the GA6 deadline. It does not submit incomplete or ambiguous chart data.

## Current status

The chart is not open yet, so the live chart format and report form have not been verified. The worker supports common Chart.js, Plotly, and Highcharts chart data. If the page uses another format or its controls differ, the worker will stop without submitting.

## Privacy

Do not add student emails, signed links, cookies, tokens, or credentials to this public repository. Keep secrets in Railway variables only.
