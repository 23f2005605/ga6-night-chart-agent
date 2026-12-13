const { chromium } = require('playwright');

const chartUrl = process.env.GA6_CHART_URL;
const githubToken = process.env.GITHUB_TOKEN;
const repository = process.env.GITHUB_REPOSITORY || '23f2005605/ga6-night-chart-agent';
const deadline = Date.parse('2026-12-20T18:29:00Z');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

if (!chartUrl || !githubToken || !repository.includes('/')) {
  console.error('Missing required Railway variables.');
  process.exit(1);
}

function dateCode(value) {
  const match = String(value).match(/\bD(\d{1,2})\b/i);
  return match ? 'D' + match[1].padStart(2, '0') : null;
}

function wholeDollar(value) {
  const n = typeof value === 'number' ? value : Number(String(value).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && Math.abs(n - Math.round(n)) < 1e-7 ? Math.round(n) : null;
}

async function inspectChart(page) {
  return page.evaluate(() => {
    const text = document.body ? document.body.innerText : '';
    const attr = document.querySelector('[data-assignment-id]');
    const assignmentMatch = text.match(/assignment(?:\s+id)?\s*[:#]\s*([A-Za-z0-9._-]+)/i);
    const assignment = (attr && attr.getAttribute('data-assignment-id')) || (assignmentMatch && assignmentMatch[1]) || null;
    const charts = [];
    const w = window;

    if (w.Chart && typeof w.Chart.getChart === 'function') {
      for (const canvas of document.querySelectorAll('canvas')) {
        const chart = w.Chart.getChart(canvas);
        if (!chart || !chart.data) continue;
        const labels = chart.data.labels || [];
        for (const dataset of chart.data.datasets || []) {
          charts.push({ label: dataset.label || '', labels, values: dataset.data || [] });
        }
      }
    }

    for (const plot of document.querySelectorAll('.js-plotly-plot')) {
      for (const series of plot.data || []) {
        if (Array.isArray(series.x) && Array.isArray(series.y)) {
          charts.push({ label: series.name || '', labels: series.x, values: series.y });
        }
      }
    }

    if (w.Highcharts && Array.isArray(w.Highcharts.charts)) {
      for (const chart of w.Highcharts.charts) {
        if (!chart || !Array.isArray(chart.series)) continue;
        for (const series of chart.series) {
          const points = series.points || [];
          const categories = chart.xAxis && chart.xAxis[0] ? chart.xAxis[0].categories : [];
          const labels = points.map(point => point.category ?? categories[point.index] ?? point.x);
          const values = points.map(point => point.y);
          charts.push({ label: series.name || '', labels, values });
        }
      }
    }

    return { assignment, charts, unavailable: /no chart currently available/i.test(text) };
  });
}

function makeReport(info) {
  if (!info.assignment || !Array.isArray(info.charts)) return null;
  const named = info.charts.filter(chart => /revenue/i.test(chart.label));
  const candidates = named.length ? named : info.charts;
  if (candidates.length !== 1) return null;
  const chart = candidates[0];
  if (!Array.isArray(chart.labels) || !Array.isArray(chart.values) || chart.labels.length === 0 || chart.labels.length !== chart.values.length) return null;
  const values = {};
  for (let i = 0; i < chart.labels.length; i++) {
    const code = dateCode(chart.labels[i]);
    const amount = wholeDollar(chart.values[i] && typeof chart.values[i] === 'object' ? chart.values[i].y : chart.values[i]);
    if (!code || amount === null || Object.prototype.hasOwnProperty.call(values, code)) return null;
    values[code] = amount;
  }
  return { assignment: String(info.assignment), values };
}

async function github(path, method = 'GET', body) {
  const response = await fetch('https://api.github.com/repos/' + repository + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + githubToken,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  if (!response.ok) throw new Error('github_api_failed');
  return response.json();
}

async function createBlob(content) {
  const result = await github('/git/blobs', 'POST', { content: Buffer.from(content, 'utf8').toString('base64'), encoding: 'base64' });
  return result.sha;
}

async function publish(report) {
  const ref = await github('/git/ref/heads/main');
  const parentSha = ref.object.sha;
  const parent = await github('/git/commits/' + parentSha);
  const reportText = JSON.stringify(report, null, 2) + '\n';
  const readme = '# GA6 Chart Agent\n\nAutomated report for TDS 2026 Sep GA6 question 2. This commit contains the report, extraction instructions, and a reproducible record of the chart extraction. No signed URLs, cookies, tokens, or student email addresses are included.\n';
  const extract = 'The report was extracted from the interactive GA6 chart using the worker in src/agent.js. The worker reads date labels and exact whole-dollar values from the chart, validates every date code and amount, creates report.json, and commits report.json, README.md, and extract.txt together. Private signed URLs and GitHub credentials are supplied only as Railway variables and are never printed or committed.\n';
  const entries = [];
  for (const [path, content] of [['report.json', reportText], ['README.md', readme], ['extract.txt', extract]]) {
    entries.push({ path, mode: '100644', type: 'blob', sha: await createBlob(content) });
  }
  const tree = await github('/git/trees', 'POST', { base_tree: parent.tree.sha, tree: entries });
  const commit = await github('/git/commits', 'POST', { message: 'Publish GA6 Q2 chart report', tree: tree.sha, parents: [parentSha] });
  await github('/git/refs/heads/main', 'PATCH', { sha: commit.sha, force: false });
  return 'https://github.com/' + repository + '/blob/' + commit.sha + '/report.json';
}

async function submit(page, permalink) {
  const fields = page.locator('input, textarea');
  for (let i = 0; i < await fields.count(); i++) {
    const field = fields.nth(i);
    const info = await field.evaluate(el => ({
      label: el.getAttribute('aria-label') || '',
      placeholder: el.getAttribute('placeholder') || '',
      name: el.getAttribute('name') || '',
      parent: el.parentElement ? el.parentElement.innerText : ''
    }));
    if (/permalink/i.test(info.label + ' ' + info.placeholder + ' ' + info.name + ' ' + info.parent)) {
      await field.fill(permalink);
      const button = page.getByRole('button', { name: /submit and grade/i });
      if (await button.count()) {
        await button.click();
        await page.waitForTimeout(2000);
        return /submitted|score|saved/i.test(await page.locator('body').innerText());
      }
    }
  }
  return false;
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    while (Date.now() < deadline) {
      try {
        await page.goto(chartUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(2000);
        const info = await inspectChart(page);
        const report = makeReport(info);
        if (report) {
          const permalink = await publish(report);
          const submitted = await submit(page, permalink);
          if (submitted) {
            console.log('Report committed and submitted.');
            return;
          }
          console.error('Report committed, but the submission form could not be verified.');
          return;
        }
        console.log(info.unavailable ? 'Chart not open yet.' : 'No unambiguous chart data found; waiting.');
      } catch (_) {
        console.log('Chart check failed; retrying without exposing credentials.');
      }
      await wait(30000);
    }
    console.log('GA6 deadline reached; stopping monitor.');
  } finally {
    await browser.close();
  }
})();
